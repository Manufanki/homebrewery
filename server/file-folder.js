/**
 * Lets the file-mode user choose which folder on disk holds their Markdown files.
 *
 * - The folder manager owns the current file store and swaps it when another folder is chosen.
 * - The choice (and a short list of recent folders) is remembered in a small JSON settings
 *   file, so it survives restarts. An explicitly configured folder (--hb_files / HB_FILES)
 *   still wins at startup.
 * - A minimal directory browser lets the UI navigate the local disk to pick a folder.
 *
 * File mode only listens on 127.0.0.1 and app.js rejects foreign hosts/origins, so these
 * endpoints are only reachable from the local machine.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const fail = (status, message)=>Object.assign(new Error(message), { status });
const MAX_RECENT = 8;

const isDirectory = (dir)=>{
	try { return fs.statSync(dir).isDirectory(); } catch { return false; }
};

const readSettings = (settingsFile)=>{
	try {
		const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
		return {
			root   : typeof settings.root === 'string' ? settings.root : null,
			recent : Array.isArray(settings.recent) ? settings.recent.filter((entry)=>typeof entry === 'string') : [],
		};
	} catch {
		return { root: null, recent: [] };
	}
};

export function createFolderManager({ configuredDirectory, defaultDirectory, settingsFile, createStore }) {
	const defaultRoot = path.resolve(configuredDirectory || defaultDirectory);
	const settings = readSettings(settingsFile);
	// An explicit --hb_files wins; otherwise reopen the last chosen folder if it still exists.
	const startDirectory = !configuredDirectory && settings.root && isDirectory(settings.root) ? settings.root : defaultRoot;
	let store = createStore(startDirectory);
	let recent = settings.recent;

	const persist = ()=>{
		try {
			fs.writeFileSync(settingsFile, `${JSON.stringify({ root: store.root, recent }, null, '\t')}\n`);
		} catch (error) {
			console.warn(`Could not remember the Markdown folder in ${settingsFile}: ${error.message}`);
		}
	};

	const info = ()=>({
		root           : store.root,
		defaultRoot,
		configured     : Boolean(configuredDirectory),
		recent         : recent.filter((dir)=>dir !== store.root && isDirectory(dir)),
	});

	const switchTo = (directory, { create = false } = {})=>{
		if(typeof directory !== 'string' || !directory.trim()) throw fail(400, 'Choose a folder.');
		if(directory.includes('\0')) throw fail(400, 'Invalid folder path.');
		if(!path.isAbsolute(directory.trim())) throw fail(400, 'Enter a full folder path, e.g. C:\\Users\\me\\Documents\\Brews.');
		const target = path.resolve(directory.trim());
		if(!fs.existsSync(target)) {
			if(!create) throw fail(404, `Folder not found: ${target}`);
			fs.mkdirSync(target, { recursive: true });
		}
		if(!isDirectory(target)) throw fail(400, `Not a folder: ${target}`);
		const previous = store.root;
		store = createStore(target);
		recent = [previous, ...recent].filter((dir, index, all)=>dir !== store.root && all.indexOf(dir) === index).slice(0, MAX_RECENT);
		persist();
		return info();
	};

	return { current: ()=>store, info, switchTo };
}

// List the sub-folders of `directory` (or the starting points when it is empty).
export function browseDirectory(directory, { home = os.homedir(), platform = process.platform } = {}) {
	if(!directory) {
		const places = [{ name: 'Home', path: home }];
		if(platform === 'win32') {
			for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
				const drive = `${letter}:\\`;
				if(isDirectory(drive)) places.push({ name: `${letter}:`, path: drive });
			}
		} else {
			places.push({ name: '/', path: '/' });
		}
		return { path: null, parent: null, markdownFiles: 0, entries: places };
	}

	if(!path.isAbsolute(directory)) throw fail(400, 'Enter a full folder path.');
	const target = path.resolve(directory);
	if(!isDirectory(target)) throw fail(404, `Folder not found: ${target}`);
	let dirents;
	try {
		dirents = fs.readdirSync(target, { withFileTypes: true });
	} catch {
		throw fail(403, `Cannot open ${target}`);
	}
	const entries = dirents
		.filter((entry)=>entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.startsWith('$'))
		.map((entry)=>({ name: entry.name, path: path.join(target, entry.name) }))
		.sort((left, right)=>left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }));
	const markdownFiles = dirents.filter((entry)=>entry.isFile() && /\.md$/i.test(entry.name)).length;
	const parent = path.dirname(target);
	// At a drive/filesystem root, "up" goes back to the list of starting points.
	return { path: target, parent: parent === target ? '' : parent, markdownFiles, entries };
}

export function folderRoutes(manager, options = {}) {
	const router = express.Router();
	router.use('/api/folder', (req, res, next)=>{
		if(req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ message: 'Cross-site requests are not allowed.' });
		next();
	});
	router.get('/api/folder', (req, res)=>res.json(manager.info()));
	router.get('/api/folder/browse', (req, res)=>{
		res.set('Cache-Control', 'no-store');
		res.json(browseDirectory(typeof req.query.path === 'string' ? req.query.path : '', options));
	});
	router.put('/api/folder', (req, res)=>{
		const folder = manager.switchTo(req.body?.path, { create: req.body?.create === true });
		res.json({ ...folder, files: manager.current().list() });
	});
	return router;
}

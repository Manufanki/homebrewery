import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
import { DEFAULT_BREW } from './brewDefaults.js';
import { splitTextStyleAndMetadata } from '../shared/helpers.js';
import Themes from '../themes/themes.json' with { type: 'json' };
import { createStyleTemplateStore, styleTemplateRoutes } from './style-templates.js';
import { createAssetResolver, parseMounts } from './asset-resolver.js';

const fail = (status, message)=>Object.assign(new Error(message), { status });
const revision = (text)=>createHash('sha256').update(text).digest('hex');
const fileId = (name)=>Buffer.from(name).toString('base64url');

export function createFileStorage(directory, serialize, styleTemplates = createStyleTemplateStore(), { globalMounts = [], logger = console } = {}) {
	fs.mkdirSync(directory, { recursive: true });
	const root = fs.realpathSync(directory);
	const locks = new Set();
	const assets = createAssetResolver({ root, globalMounts, logger });

	const resolve = (name)=>{
		if(typeof name !== 'string' || !name || name.includes('\\') || name.includes('\0') || name.includes(':') || path.posix.isAbsolute(name) || name.split('/').some((part)=>!part || part === '.' || part === '..'))
			throw fail(400, 'Invalid file path.');
		const target = path.resolve(root, name);
		if(!target.startsWith(root + path.sep)) throw fail(403, 'File is outside the Markdown folder.');
		let current = root;
		for (const part of name.split('/')) {
			current = path.join(current, part);
			if(fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw fail(403, 'Symbolic links are not supported.');
		}
		return target;
	};

	const decode = (id)=>{
		const name = Buffer.from(id, 'base64url').toString('utf8');
		if(fileId(name) !== id || !/\.md$/i.test(name)) throw fail(400, 'Invalid Markdown file ID.');
		resolve(name);
		return name;
	};

	const read = (id)=>{
		const name = decode(id);
		const target = resolve(name);
		if(!fs.existsSync(target) || !fs.statSync(target).isFile()) throw fail(404, 'Markdown file not found.');
		const source = fs.readFileSync(target, 'utf8');
		const stats = fs.statSync(target);
		const brew = { ...structuredClone(DEFAULT_BREW), title: path.basename(name, path.extname(name)), text: source };
		splitTextStyleAndMetadata(brew);
		if(brew.styleTemplate) {
			const template = styleTemplates.read(brew.styleTemplate);
			brew.styleTemplate = template.id;
			if(brew.style === undefined) brew.style = template.css;
		}
		return { ...brew, filePath: name, editId: id, shareId: id, version: revision(source), createdAt: stats.birthtime, updatedAt: stats.mtime };
	};

	// Folders that never hold brews but can be huge, and limits so that picking a very large
	// folder (a whole drive, the home folder) cannot stall the server.
	const SKIPPED_FOLDERS = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information']);
	const MAX_DEPTH = 8;
	const MAX_FILES = 5000;
	const list = ()=>{
		const files = [];
		const walk = (folder, depth)=>{
			let entries;
			try {
				entries = fs.readdirSync(folder ? resolve(folder) : root, { withFileTypes: true });
			} catch (error) {
				if(!folder) throw error;
				return; // unreadable sub-folder (permissions): skip it
			}
			for (const entry of entries) {
				if(files.length >= MAX_FILES) return;
				const name = folder ? `${folder}/${entry.name}` : entry.name;
				if(entry.isSymbolicLink() || entry.name.startsWith('.') || SKIPPED_FOLDERS.has(entry.name)) continue;
				if(entry.isDirectory()) {
					if(depth < MAX_DEPTH) walk(name, depth + 1);
				} else if(entry.isFile() && /\.md$/i.test(entry.name)) {
					files.push({ filePath: name, editId: fileId(name), title: path.basename(entry.name, path.extname(entry.name)) });
				}
			}
		};
		walk('', 0);
		return files.sort((left, right)=>left.filePath.localeCompare(right.filePath));
	};

	// Per-brew mounts from the `mounts:` entry of a brew's metadata block; relative folders are
	// resolved against the brew's own folder. Cached until the Markdown file changes.
	const brewMountCache = new Map();
	const brewMounts = (id)=>{
		const name = decode(id);
		const target = resolve(name);
		let stats;
		try { stats = fs.statSync(target); } catch { return []; }
		const key = `${stats.mtimeMs}:${stats.size}`;
		const cached = brewMountCache.get(id);
		if(cached?.key === key) return cached.mounts;
		let mounts = [];
		try {
			const brew = read(id);
			mounts = parseMounts(brew.mounts, { baseDir: path.dirname(target), source: name, logger });
		} catch (error) {
			logger.warn(`Cannot read asset mounts of ${name}: ${error.message}`);
		}
		brewMountCache.set(id, { key, mounts });
		return mounts;
	};

	const resolveAsset = (requestPath, { brewId } = {})=>assets.resolveAsset(requestPath, { brewMounts: brewId ? brewMounts(brewId) : [] });

	const save = (name, brew, create = false)=>{
		if(!/\.md$/i.test(name)) throw fail(400, 'Only .md files can be saved.');
		const target = resolve(name);
		if(typeof brew.text !== 'string') throw fail(400, 'Markdown text is required.');
		if(locks.has(target)) throw fail(409, 'A save is already in progress.');
		locks.add(target);
		let temporary;
		try {
			const exists = fs.existsSync(target);
			if(create && exists) throw fail(409, 'A file with this name already exists.');
			if(!create && !exists) throw fail(404, 'Markdown file not found.');
			if(!create && revision(fs.readFileSync(target, 'utf8')) !== brew.version) throw fail(409, 'This file changed on disk. Reload before saving to avoid overwriting those changes.');
			fs.mkdirSync(path.dirname(target), { recursive: true });
			temporary = path.join(path.dirname(target), `.${randomUUID()}.tmp`);
			const savedBrew = { ...structuredClone(DEFAULT_BREW), ...brew };
			if(savedBrew.styleTemplate) {
				const template = styleTemplates.read(savedBrew.styleTemplate);
				if(savedBrew.style === undefined || savedBrew.style === template.css) {
					savedBrew.styleTemplate = template.id;
					delete savedBrew.style;
				} else delete savedBrew.styleTemplate;
			}
			fs.writeFileSync(temporary, serialize(savedBrew), { encoding: 'utf8', flag: 'wx' });
			if(create) {
				fs.linkSync(temporary, target);
				fs.unlinkSync(temporary);
			} else {
				fs.renameSync(temporary, target);
			}
			return read(fileId(name));
		} finally {
			if(temporary && fs.existsSync(temporary)) fs.unlinkSync(temporary);
			locks.delete(target);
		}
	};

	return { root, resolve, resolveAsset, mounts: assets.mounts, brewMounts, decode, read, list, save, styleTemplates };
}

// `source` is either a file store or a folder manager ({ current() }) whose store can change
// while the server runs; every request uses the store that is current at that moment.
export function fileStorageRoutes(source, { themeHandler, defaultMetaTags }) {
	const currentStore = typeof source.current === 'function' ? ()=>source.current() : ()=>source;
	const router = express.Router();
	router.use((req, res, next)=>{
		if(!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
			const origin = req.get('origin');
			if((origin && origin !== `${req.protocol}://${req.get('host')}`) || req.get('sec-fetch-site') === 'cross-site')
				return res.status(403).json({ message: 'Cross-origin writes are not allowed.' });
		}
		next();
	});
	router.get('/api/files', (req, res)=>res.json(currentStore().list()));
	router.post('/api/restart', (req, res)=>{
		if(!req.app.locals.restartHomebrewery) return res.status(503).json({ message: 'Restart is unavailable in this server.' });
		if(req.app.locals.restarting) return res.status(409).json({ message: 'Homebrewery is already restarting.' });
		req.app.locals.restarting = true;
		res.once('finish', ()=>setImmediate(req.app.locals.restartHomebrewery));
		res.json({ ok: true });
	});
	router.post('/api/images', express.raw({ type: 'image/*', limit: '10mb' }), (req, res)=>{
		const image = req.body;
		const signatures = {
			'image/png': ['png', (data)=>data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
			'image/jpeg': ['jpg', (data)=>data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))],
			'image/gif': ['gif', (data)=>['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString())],
			'image/webp': ['webp', (data)=>data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP'],
		};
		const format = signatures[req.get('content-type')?.split(';')[0]];
		if(!Buffer.isBuffer(image) || !format || !format[1](image)) throw fail(400, 'Choose a PNG, JPEG, GIF, or WebP image (up to 10 MB).');
		const name = `assets/dropped/${randomUUID()}.${format[0]}`;
		const target = currentStore().resolve(name);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, image, { flag: 'wx' });
		res.status(201).json({ url: `/files/content/${name}` });
	});
	router.use(styleTemplateRoutes(currentStore().styleTemplates));
	router.post('/api', (req, res)=>{
		if(typeof req.body.filePath !== 'string') throw fail(400, 'Choose a Markdown file path.');
		res.status(201).json(currentStore().save(req.body.filePath, req.body, true));
	});
	router.put('/api/update/:id', (req, res)=>{
		const store = currentStore();
		res.json(store.save(store.decode(req.params.id), req.body));
	});
	router.get('/api/theme/:renderer/:id', (req, res, next)=>{
		let theme = req.params.id;
		const renderer = req.params.renderer === 'legacy' ? 'Legacy' : req.params.renderer;
		const seen = new Set();
		while (theme) {
			if(!Object.hasOwn(Themes[renderer] || {}, theme) || seen.has(theme)) throw fail(404, 'Only built-in themes are available in file mode.');
			seen.add(theme);
			theme = Themes[renderer][theme].baseTheme;
		}
		Promise.resolve(themeHandler(req, res)).catch(next);
	});
	router.get('/api/fetch/:id', (req, res)=>{
		res.set('Cache-Control', 'no-store');
		res.json({ brew: currentStore().read(req.params.id) });
	});
	router.get('/download/:id', (req, res)=>{
		const name = currentStore().decode(req.params.id);
		res.download(currentStore().resolve(name));
	});
	// Images and fonts: the Markdown folder first, then asset mounts (see asset-resolver.js).
	// /files/brew/<id>/... additionally applies the mounts from that brew's metadata.
	const sendAsset = (req, res, next, brewId)=>{
		const asset = currentStore().resolveAsset(req.params.name.join('/'), { brewId });
		if(!asset) return res.sendStatus(404);
		res.set('Cache-Control', 'no-store');
		res.sendFile(asset.file, (error)=>{ if(error) next(error); });
	};
	router.get('/files/content/{*name}', (req, res, next)=>sendAsset(req, res, next));
	router.get('/files/brew/:id/{*name}', (req, res, next)=>sendAsset(req, res, next, req.params.id));
	router.get(['/', '/files'], (req, res, next)=>{
		req.brews = currentStore().list();
		req.customUrl = '/files';
		req.ogMeta = { ...defaultMetaTags, title: 'Markdown Files' };
		next();
	});
	router.get('/new', (req, res)=>res.redirect('/files?new=1'));
	router.get(['/edit/:id', '/share/:id'], (req, res, next)=>{
		req.brew = currentStore().read(req.params.id);
		req.userThemes = [];
		const folder = path.posix.dirname(req.brew.filePath);
		// The id goes into the path, not the query: relative URLs drop the base URL's query.
		const contentBase = Array.isArray(req.brew.mounts) && req.brew.mounts.length ? `/files/brew/${req.params.id}/` : '/files/content/';
		req.assetBase = `${contentBase}${folder === '.' ? '' : `${folder.split('/').map(encodeURIComponent).join('/')}/`}`;
		req.ogMeta = { ...defaultMetaTags, title: req.brew.title };
		res.set('Cache-Control', 'no-store');
		next();
	});
	router.use('/api', (req, res)=>res.status(404).json({ message: 'This operation is unavailable in file mode.' }));
	return router;
}
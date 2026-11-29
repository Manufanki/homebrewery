import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createFileStorage, fileStorageRoutes } from './file-storage.js';
import { createFolderManager, folderRoutes, browseDirectory } from './file-folder.js';

describe('Markdown folder selection', ()=>{
	let base;
	let first;
	let second;
	let settingsFile;
	const makeManager = (extra = {})=>createFolderManager({
		defaultDirectory : first,
		settingsFile,
		createStore      : (directory)=>createFileStorage(directory, (brew)=>brew.text),
		...extra,
	});
	const makeApp = (manager)=>{
		const app = express();
		app.use(express.json());
		app.use(folderRoutes(manager));
		app.use(fileStorageRoutes(manager, { themeHandler: (req, res)=>res.json({}), defaultMetaTags: {} }));
		app.use((error, req, res, next)=>res.status(error.status || 500).json({ message: error.message }));
		return app;
	};

	beforeEach(()=>{
		base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hb-folders-')));
		first = path.join(base, 'first');
		second = path.join(base, 'second');
		fs.mkdirSync(first);
		fs.mkdirSync(path.join(second, 'chapter'), { recursive: true });
		fs.writeFileSync(path.join(first, 'one.md'), '# One\n');
		fs.writeFileSync(path.join(second, 'chapter', 'two.md'), '# Two\n');
		settingsFile = path.join(base, 'settings.json');
	});
	afterEach(()=>fs.rmSync(base, { recursive: true, force: true }));

	it('switches folders and serves files from the new folder', async ()=>{
		const app = makeApp(makeManager());
		const before = await request(app).get('/api/files').expect(200);
		expect(before.body.map((file)=>file.filePath)).toEqual(['one.md']);

		const switched = await request(app).put('/api/folder').send({ path: second }).expect(200);
		expect(switched.body.root).toBe(second);
		expect(switched.body.files.map((file)=>file.filePath)).toEqual(['chapter/two.md']);
		expect(switched.body.recent).toEqual([first]);

		const files = await request(app).get('/api/files').expect(200);
		const brew = await request(app).get(`/api/fetch/${files.body[0].editId}`).expect(200);
		expect(brew.body.brew.text).toBe('# Two\n');
	});

	it('remembers the chosen folder across restarts, unless a folder is configured explicitly', ()=>{
		makeManager().switchTo(second);
		expect(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).root).toBe(second);
		expect(makeManager().current().root).toBe(second);
		expect(makeManager({ configuredDirectory: first }).current().root).toBe(first);
	});

	it('falls back to the default folder when the remembered one is gone', ()=>{
		makeManager().switchTo(second);
		fs.rmSync(second, { recursive: true });
		expect(makeManager().current().root).toBe(first);
	});

	it('rejects relative, missing and non-folder paths, and creates folders only on request', async ()=>{
		const app = makeApp(makeManager());
		await request(app).put('/api/folder').send({ path: 'relative/folder' }).expect(400);
		await request(app).put('/api/folder').send({ path: path.join(base, 'missing') }).expect(404);
		await request(app).put('/api/folder').send({ path: path.join(first, 'one.md') }).expect(400);
		await request(app).put('/api/folder').send({}).expect(400);
		const created = await request(app).put('/api/folder').send({ path: path.join(base, 'brand-new'), create: true }).expect(200);
		expect(created.body.files).toEqual([]);
		expect(fs.existsSync(path.join(base, 'brand-new'))).toBe(true);
	});

	it('refuses cross-site requests', async ()=>{
		const app = makeApp(makeManager());
		await request(app).get('/api/folder').set('Sec-Fetch-Site', 'cross-site').expect(403);
		await request(app).get('/api/folder/browse').set('Sec-Fetch-Site', 'cross-site').expect(403);
	});

	it('browses sub-folders and counts Markdown files', async ()=>{
		fs.mkdirSync(path.join(second, '.hidden'));
		fs.writeFileSync(path.join(second, 'top.md'), '# Top\n');
		const listing = browseDirectory(second);
		expect(listing.path).toBe(second);
		expect(listing.parent).toBe(base);
		expect(listing.markdownFiles).toBe(1);
		expect(listing.entries).toEqual([{ name: 'chapter', path: path.join(second, 'chapter') }]);

		const app = makeApp(makeManager());
		const response = await request(app).get('/api/folder/browse').query({ path: base }).expect(200);
		expect(response.body.entries.map((entry)=>entry.name)).toEqual(['first', 'second']);
		await request(app).get('/api/folder/browse').query({ path: 'relative' }).expect(400);
	});

	it('starts browsing from home and the drives', ()=>{
		const start = browseDirectory('', { home: first, platform: 'linux' });
		expect(start.path).toBeNull();
		expect(start.entries).toEqual([{ name: 'Home', path: first }, { name: '/', path: '/' }]);
	});

	it('skips unreadable and heavy folders when listing files', ()=>{
		fs.mkdirSync(path.join(first, 'node_modules', 'pkg'), { recursive: true });
		fs.writeFileSync(path.join(first, 'node_modules', 'pkg', 'README.md'), 'x');
		expect(makeManager().current().list().map((file)=>file.filePath)).toEqual(['one.md']);
	});
});

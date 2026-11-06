import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import config from './config.js';
import createApp from './app.js';
import { createStyleTemplateStore, styleTemplateRoutes } from './style-templates.js';
import { createFileStorage } from './file-storage.js';
import api from './homebrew.api.js';

describe('Shared style templates', ()=>{
	let directory;
	let templates;
	beforeEach(()=>{
		directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-styles-'));
		templates = createStyleTemplateStore(path.join(directory, 'styles'));
	});
	afterEach(()=>fs.rmSync(directory, { recursive: true, force: true }));
	test('saves CSS and requires a matching revision to overwrite', ()=>{
		const saved = templates.save('custom', '.page { color: red; }');
		expect(templates.list()).toEqual([saved]);
		expect(()=>templates.save('custom', 'bad')).toThrow('already exists');
		expect(templates.save('custom', 'new', saved.version).css).toBe('new');
	});
	test('rejects traversal and invalid content', ()=>{
		expect(()=>templates.save('../outside', 'bad')).toThrow('Invalid');
		expect(()=>templates.save('valid', {})).toThrow('CSS');
	});
	test('normalizes Windows line endings before exposing CSS to CodeMirror', ()=>{
		const saved = templates.save('windows', '.page {\r\n  color: red;\r\n}\r\n');
		expect(saved.css).toBe('.page {\n  color: red;\n}\n');
	});
	test('shared routes expose styles independently of Markdown file storage', async ()=>{
		templates.save('custom', '.page {}');
		const app = express();
		app.use(express.json(), styleTemplateRoutes(templates));
		const response = await request(app).get('/api/style-templates').expect(200).expect('Cache-Control', 'no-store');
		expect(response.body.map((style)=>style.id)).toEqual(['custom']);
		await request(app).get('/api/style-templates').set('Host', 'attacker.example').expect(403);
		await request(app).put('/api/style-templates/evil').set('Origin', 'https://attacker.example').send({ css: '' }).expect(403);
	});
	test('local database mode lists both bundled templates before the brew API', async ()=>{
		const originalGet = config.get.bind(config);
		const settings = { storage_mode: 'mongo', node_env: 'local' };
		const mock = jest.spyOn(config, 'get').mockImplementation((key)=>Object.hasOwn(settings, key) ? settings[key] : originalGet(key));
		try {
			const app = await createApp();
			const response = await request(app).get('/api/style-templates').expect(200);
			expect(response.body.map((style)=>style.id)).toEqual(expect.arrayContaining(['adventures-in-middleearth', 'phb']));
			await request(app).get('/staticFonts/Libra%20BT.ttf').expect(200);
		} finally { mock.mockRestore(); }
	});
	test('loads metadata references and saves without embedding shared CSS', ()=>{
		templates.save('custom', '.page { color: red; }');
		const store = createFileStorage(path.join(directory, 'markdown'), api.mergeBrewText, templates);
		const saved = store.save('test.md', { text: '# Book', styleTemplate: 'custom' }, true);
		expect(saved.style).toBe(templates.read('custom').css);
		expect(saved.styleTemplate).toBe('custom');
		store.save('test.md', { ...saved, text: '# Changed' });
		const source = fs.readFileSync(path.join(directory, 'markdown/test.md'), 'utf8');
		expect(source).toContain('styleTemplate: custom');
		expect(source).not.toContain('```css');
		const edited = store.save('test.md', { ...store.read(saved.editId), style: 'custom edits' });
		expect(edited.styleTemplate).toBeUndefined();
		expect(edited.style).toContain('custom edits');
	});
});
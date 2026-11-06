import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import express from 'express';

export const STYLE_TEMPLATE_DIRECTORY = fileURLToPath(new URL('../../style templates/', import.meta.url));
const fail = (status, message)=>Object.assign(new Error(message), { status });
const revision = (css)=>createHash('sha256').update(css).digest('hex');

export function createStyleTemplateStore(directory = STYLE_TEMPLATE_DIRECTORY) {
	fs.mkdirSync(directory, { recursive: true });
	if(fs.lstatSync(directory).isSymbolicLink()) throw fail(403, 'Style directory cannot be a symbolic link.');
	const resolve = (id)=>{
		const normalized = id === 'erebor' ? 'adventures-in-middleearth' : id;
		if(typeof normalized !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized)) throw fail(400, 'Invalid style template ID.');
		const target = path.join(directory, `${normalized}.css`);
		if(fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw fail(403, 'Style files cannot be symbolic links.');
		return { id: normalized, target };
	};
	const read = (id)=>{
		const resolved = resolve(id);
		if(!fs.existsSync(resolved.target)) throw fail(404, `Style template not found: ${id}`);
		const css = fs.readFileSync(resolved.target, 'utf8').replaceAll('\r\n', '\n');
		const names = { 'adventures-in-middleearth': 'Adventures in Middleearth', phb: 'Standard D&D 5e (PHB)' };
		return { id: resolved.id, name: names[resolved.id] || resolved.id.replaceAll('-', ' '), css, version: revision(css) };
	};
	const list = ()=>fs.readdirSync(directory, { withFileTypes: true })
		.filter((entry)=>entry.isFile() && /^[a-z0-9]+(?:-[a-z0-9]+)*\.css$/.test(entry.name))
		.map((entry)=>read(entry.name.slice(0, -4)));
	const save = (id, css, expectedVersion)=>{
		const resolved = resolve(id);
		if(typeof css !== 'string' || Buffer.byteLength(css) > 1024 * 1024) throw fail(400, 'CSS must be text smaller than 1 MB.');
		if(fs.existsSync(resolved.target) && read(resolved.id).version !== expectedVersion) throw fail(409, 'Style already exists or changed. Reload before overwriting.');
		const temporary = path.join(directory, `.${randomUUID()}.tmp`);
		try {
			fs.writeFileSync(temporary, css, { flag: 'wx' });
			fs.renameSync(temporary, resolved.target);
		} finally { if(fs.existsSync(temporary)) fs.unlinkSync(temporary); }
		return read(resolved.id);
	};
	return { read, list, save };
}

export function styleTemplateRoutes(store = createStyleTemplateStore()) {
	const router = express.Router();
	router.use('/api/style-templates', (req, res, next)=>{
		if(!['localhost', '127.0.0.1'].includes(req.hostname)) return res.status(403).json({ message: 'Style templates are only available on localhost.' });
		const origin = req.get('origin');
		if((origin && origin !== `${req.protocol}://${req.get('host')}`) || req.get('sec-fetch-site') === 'cross-site')
			return res.status(403).json({ message: 'Cross-origin style access is not allowed.' });
		next();
	});
	router.get('/api/style-templates', (req, res)=>{
		res.set('Cache-Control', 'no-store');
		res.json(store.list());
	});
	router.put('/api/style-templates/:id', (req, res)=>res.json(store.save(req.params.id, req.body.css, req.body.version)));
	return router;
}
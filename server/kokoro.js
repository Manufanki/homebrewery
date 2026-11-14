import express from 'express';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { MAX_SPEECH_CHARS } from '../client/homebrew/brewRenderer/readerText.js';
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE } from '../shared/kokoroVoices.js';

let worker;
let pending;

function synthesize(text, voice, language, context) {
	if(pending) return Promise.reject(Object.assign(new Error('Kokoro is busy.'), { status: 429 }));
	return new Promise((resolve, reject)=>{
		if(!worker) {
			const script = fileURLToPath(new URL('./kokoro-runtime.py', import.meta.url));
			const python = process.env.HB_KOKORO_PYTHON || 'python3';
			worker = process.platform === 'win32'
				? spawn(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe'), ['--distribution', process.env.HB_KOKORO_WSL || 'Ubuntu', '--exec', python, '-u', `/mnt/${script[0].toLowerCase()}/${script.slice(3).replaceAll('\\', '/')}`], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
				: spawn(python, ['-u', script], { stdio: ['pipe', 'pipe', 'inherit'] });
			createInterface({ input: worker.stdout }).on('line', (line)=>{
				const request = pending;
				if(!request) return;
				clearTimeout(request.timer);
				pending = null;
				try {
					const { wav, error } = JSON.parse(line);
					if(error) request.reject(new Error(error));
					else if(wav) request.resolve(Buffer.from(wav, 'base64'));
					else request.reject(new Error('Invalid Kokoro audio response.'));
				} catch (error) {
					request.reject(error);
				}
			});
			worker.on('error', (error)=>{
				clearTimeout(pending?.timer);
				pending?.reject(error);
				pending = null;
			});
			worker.on('close', ()=>{
				clearTimeout(pending?.timer);
				pending?.reject(new Error('Kokoro worker stopped.'));
				pending = null;
				worker = null;
			});
			worker.stdin.on('error', (error)=>{
				clearTimeout(pending?.timer);
				pending?.reject(error);
				pending = null;
			});
		}
		const timer = setTimeout(()=>{
			worker.kill();
		}, 180000);
		pending = { resolve, reject, timer };
		worker.stdin.write(`${JSON.stringify({ text, voice, language, ...context })}\n`);
	});
}

process.once('exit', ()=>worker?.kill());

export function kokoroRoutes(generate = synthesize) {
	const router = express.Router();
	router.post('/api/kokoro/speech', async (req, res)=>{
		const { text, voice = DEFAULT_KOKORO_VOICE, context_before: contextBefore = '', context_after: contextAfter = '' } = req.body || {};
		const context = { context_before: contextBefore, context_after: contextAfter };
		const selected = KOKORO_VOICES.find((entry)=>entry.id === voice);
		if(req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ message: 'Cross-origin speech requests are not allowed.' });
		if(typeof text !== 'string' || !text.trim() || text.length > MAX_SPEECH_CHARS || !selected)
			return res.status(400).json({ message: `Supply 1-${MAX_SPEECH_CHARS} characters and a supported voice.` });
		if(Object.values(context).some((word)=>typeof word !== 'string' || !/^\S{0,80}$/u.test(word)))
			return res.status(400).json({ message: 'Speech context must be one word per side, at most 80 characters.' });
		try {
			const wav = await generate(text.trim(), voice, selected.language, context);
			if(!res.destroyed) res.set('Cache-Control', 'no-store').type('audio/wav').send(wav);
		} catch (error) {
			if(!res.destroyed) res.status(error.status || 503).json({ message: error.message });
		}
	});
	return router;
}
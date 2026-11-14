import express from 'express';
import request from 'supertest';
import { kokoroRoutes } from './kokoro.js';

describe('local Kokoro speech endpoint', ()=>{
	let app;
	let generate;
	beforeEach(()=>{
		generate = jest.fn().mockResolvedValue(Buffer.from('RIFFtest'));
		app = express();
		app.use(express.json());
		app.use(kokoroRoutes(generate));
	});
	it('returns WAV audio without caching', async ()=>{
		const response = await request(app).post('/api/kokoro/speech').send({ text: ' Hello ' });
		expect(response.status).toBe(200);
		expect(response.headers['content-type']).toContain('audio/wav');
		expect(response.headers['cache-control']).toBe('no-store');
		expect(generate).toHaveBeenCalledWith('Hello', 'AV_thorsten', 'de', { context_before: '', context_after: '' });
	});
	it.each([['AV_julia', 'de'], ['AV_cori', 'en']])('routes %s to its trained language adapter', async (voice, language)=>{
		expect((await request(app).post('/api/kokoro/speech').send({ text: 'Hello', voice, language: 'wrong' })).status).toBe(200);
		expect(generate).toHaveBeenCalledWith('Hello', voice, language, { context_before: '', context_after: '' });
	});
	it('passes bounded neighboring-word context without adding it to spoken text', async ()=>{
		const context = { context_before: 'vorher', context_after: 'danach' };
		expect((await request(app).post('/api/kokoro/speech').send({ text: 'Hello', ...context })).status).toBe(200);
		expect(generate).toHaveBeenCalledWith('Hello', 'AV_thorsten', 'de', context);
	});
	it.each([null, 12, 'two words', 'x'.repeat(81)])('rejects unbounded context: %j', async (contextBefore)=>{
		expect((await request(app).post('/api/kokoro/speech').send({ text: 'Hello', context_before: contextBefore })).status).toBe(400);
		expect(generate).not.toHaveBeenCalled();
	});
	it.each([{ text: '' }, { text: 'x'.repeat(401) }, { text: 12 }, { text: 'Hello', voice: '../bad' }])('rejects invalid or oversized input: %j', async (body)=>{
		expect((await request(app).post('/api/kokoro/speech').send(body)).status).toBe(400);
		expect(generate).not.toHaveBeenCalled();
	});
	it('rejects cross-site requests', async ()=>{
		expect((await request(app).post('/api/kokoro/speech').set('Sec-Fetch-Site', 'cross-site').send({ text: 'Hello' })).status).toBe(403);
	});
	it('reports model failures and busy status', async ()=>{
		generate.mockRejectedValue(Object.assign(new Error('Busy'), { status: 429 }));
		expect((await request(app).post('/api/kokoro/speech').send({ text: 'Hello' })).status).toBe(429);
	});
});
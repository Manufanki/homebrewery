import express from 'express';
import request from 'supertest';
import { pdfExportRoutes, prepareHtml, sanitizeFileName } from './pdf-export.js';

describe('PDF export', ()=>{
	it('strips scripts and lazy loading from the snapshot', ()=>{
		expect(prepareHtml('<p>a</p><script>alert(1)</script><img loading="lazy" src="x.png">'))
			.toBe('<p>a</p><img loading="eager" src="x.png">');
	});

	it('builds a safe file name', ()=>{
		expect(sanitizeFileName('Kapitel 1: Der <Drache>')).toBe('Kapitel 1 Der Drache.pdf');
		expect(sanitizeFileName('')).toBe('brew.pdf');
	});

	it('renders the posted HTML through the document route and returns a PDF', async ()=>{
		let served;
		const app = express();
		app.use(pdfExportRoutes({
			render : async (url)=>{
				const path = new URL(url).pathname;
				served = await request(app).get(path);
				return Buffer.from('%PDF-1.7');
			}
		}));
		const res = await request(app).post('/api/pdf-export').send({ html: '<html><body><h1>Hi</h1><script>x()</script></body></html>', title: 'Mein Brew' });
		expect(res.status).toBe(200);
		expect(res.headers['content-type']).toMatch('application/pdf');
		expect(res.headers['content-disposition']).toContain('Mein%20Brew.pdf');
		expect(served.status).toBe(200);
		expect(served.text).toBe('<html><body><h1>Hi</h1></body></html>');
		expect(served.headers['content-security-policy']).toContain(`script-src 'none'`);
	});

	it('rejects empty requests', async ()=>{
		const app = express();
		app.use(pdfExportRoutes({ render: async ()=>Buffer.from('') }));
		const res = await request(app).post('/api/pdf-export').send({});
		expect(res.status).toBe(400);
	});
});

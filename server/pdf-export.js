import express from 'express';
import { randomUUID } from 'node:crypto';

// Server-side PDF export with bookmarks.
//
// The browser print dialog produces PDFs without an outline. Headless Chrome can
// emit a tagged PDF whose outline (bookmarks) mirrors the document's h1-h6
// headings, so the client posts the rendered preview HTML here and we print it
// with Puppeteer. The HTML is served back to the headless browser from this
// same server, so fonts, themes and images resolve exactly like in the preview.

const MAX_HTML_LENGTH = 40 * 1024 * 1024;
const DOCUMENT_TTL_MS = 2 * 60 * 1000;
const RENDER_TIMEOUT_MS = 120 * 1000;

const documents = new Map();
let browserPromise = null;
let queue = Promise.resolve();

const loadPuppeteer = async ()=>{
	try {
		return (await import('puppeteer')).default;
	} catch (error) {
		throw Object.assign(new Error('PDF export needs the "puppeteer" package. Run `npm install` in the Homebrewery folder.'), { status: 501, cause: error });
	}
};

const getBrowser = ()=>{
	if(!browserPromise) {
		browserPromise = (async ()=>{
			const puppeteer = await loadPuppeteer();
			const args = ['--font-render-hinting=none', '--force-device-scale-factor=1'];
			if(process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox');
			const browser = await puppeteer.launch({
				headless       : true,
				executablePath : process.env.HB_PDF_CHROME || undefined,
				args,
			});
			browser.on('disconnected', ()=>{ browserPromise = null; });
			return browser;
		})();
		browserPromise.catch(()=>{ browserPromise = null; });
	}
	return browserPromise;
};

process.once('exit', ()=>{ browserPromise?.then((browser)=>browser.process()?.kill()).catch(()=>{}); });

export const sanitizeFileName = (title)=>{
	const name = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
	return `${name || 'brew'}.pdf`;
};

// Make the snapshot static and eager: no scripts, no lazy images.
export const prepareHtml = (html)=>html
	.replace(/<script\b[\s\S]*?<\/script>/gi, '')
	.replace(/\sloading=(["'])lazy\1/gi, ' loading="eager"');

// Pin the PDF page to the brew's page box: no CSS @page size from themes or Paged.js,
// no device scaling and no horizontal overflow that would make Chrome shrink-to-fit.
export const pageBoxCss = ({ width, height })=>`
@page { size: ${width}px ${height}px; margin: 0; }
body { margin: 0 !important; }
.brewRenderer, .pagesViewport, .pages { width: ${width}px !important; min-width: 0 !important; max-width: none !important; margin: 0 !important; padding: 0 !important; overflow-x: clip !important; }
.pages { zoom: 1 !important; transform: none !important; }
`;

const renderPdf = async (url)=>{
	const browser = await getBrowser();
	const page = await browser.newPage();
	try {
		page.setDefaultTimeout(RENDER_TIMEOUT_MS);
		await page.setViewport({ width: 1200, height: 1600, deviceScaleFactor: 1 });
		await page.emulateMediaType('print');
		await page.goto(url, { waitUntil: 'networkidle0', timeout: RENDER_TIMEOUT_MS });
		const size = await page.evaluate(async ()=>{
			await document.fonts.ready;
			await Promise.all([...document.images].filter((img)=>!img.complete)
				.map((img)=>new Promise((resolve)=>{ img.onload = resolve; img.onerror = resolve; })));
			const first = document.querySelector('.pages .page');
			if(!first) return null;
			// offset sizes are layout sizes: unaffected by zoom transforms on ancestors
			return { width: first.offsetWidth, height: first.offsetHeight };
		}) || { width: 816, height: 1056 };
		await page.addStyleTag({ content: pageBoxCss(size) });
		const overflow = await page.evaluate(()=>({ scrollWidth: Math.max(...[...document.querySelectorAll('.page')].map((el)=>el.getBoundingClientRect().right)), dpr: window.devicePixelRatio }));
		console.log(`PDF export: page ${size.width}x${size.height}px, document width ${overflow.scrollWidth}px, dpr ${overflow.dpr}`);
		return await page.pdf({
			printBackground     : true,
			preferCSSPageSize   : false,
			tagged              : true,
			outline             : true,
			displayHeaderFooter : false,
			scale               : 1,
			margin              : { top: 0, right: 0, bottom: 0, left: 0 },
			width               : `${size.width}px`,
			height              : `${size.height}px`,
			timeout             : RENDER_TIMEOUT_MS,
		});
	} finally {
		await page.close().catch(()=>{});
	}
};

export function pdfExportRoutes({ render = renderPdf } = {}) {
	const router = express.Router();

	router.get('/api/pdf-export/document/:token', (req, res)=>{
		const html = documents.get(req.params.token);
		if(!html) return res.status(404).send('Not found');
		res.set({
			'Cache-Control'           : 'no-store',
			'Content-Security-Policy' : `script-src 'none'; object-src 'none'`,
		}).type('html').send(html);
	});

	router.post('/api/pdf-export', express.json({ limit: '50mb' }), async (req, res)=>{
		if(req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ message: 'Cross-origin PDF export requests are not allowed.' });
		const { html, title } = req.body || {};
		if(typeof html !== 'string' || !html.trim() || html.length > MAX_HTML_LENGTH)
			return res.status(400).json({ message: 'Missing or oversized brew HTML.' });

		const token = randomUUID();
		documents.set(token, prepareHtml(html));
		const expiry = setTimeout(()=>documents.delete(token), DOCUMENT_TTL_MS);
		const url = `http://127.0.0.1:${req.socket.localPort}/api/pdf-export/document/${token}`;

		// one render at a time keeps memory use of the headless browser predictable
		const job = queue.then(()=>render(url));
		queue = job.catch(()=>{});
		try {
			const pdf = await job;
			if(res.destroyed) return;
			res.set({
				'Cache-Control'       : 'no-store',
				'Content-Disposition' : `attachment; filename*=UTF-8''${encodeURIComponent(sanitizeFileName(title))}`,
			}).type('application/pdf').send(Buffer.from(pdf));
		} catch (error) {
			console.error('PDF export failed:', error);
			if(!res.destroyed) res.status(error.status || 500).json({ message: error.message });
		} finally {
			clearTimeout(expiry);
			documents.delete(token);
		}
	});

	return router;
}

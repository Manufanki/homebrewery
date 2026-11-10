import globalJsdom from 'jsdom-global';
import { paginateAutomatically } from '../../client/homebrew/brewRenderer/automaticPagination.js';

describe('automatic pagination worker', ()=>{
	let cleanupDOM;
	const settings = {
		html      : '<article class="page"><p>Unchanged Markdown content</p></article>',
		css       : '.page { font-size: 14px; }',
		geometry  : { width: 816, height: 1056, padding: '53px 72px 64px 72px', columns: '2', gap: '34px' },
		baseUrl   : 'http://localhost:8000/files/content/',
		engineUrl : '/paged.js'
	};
	beforeEach(()=>{
		cleanupDOM = globalJsdom('', { url: 'http://localhost:8000/' });
	});
	afterEach(()=>{
		jest.useRealTimers();
		cleanupDOM();
	});
	const send = (frame, data, source = frame.contentWindow)=>window.dispatchEvent(new window.MessageEvent('message', {
		origin : location.origin, source, data
	}));

	it('passes immutable source to the worker and accepts only its matching result', async ()=>{
		const original = { ...settings };
		const promise = paginateAutomatically(settings);
		const frame = document.querySelector('iframe');
		expect(frame.getAttribute('aria-hidden')).toBe('true');
		expect(frame.srcdoc).toContain('script-src \'nonce-');
		expect(frame.srcdoc).not.toContain(settings.html);
		frame.contentWindow.postMessage = jest.fn();
		send(frame, { type: 'pagination-ready' });
		await Promise.resolve();
		const message = frame.contentWindow.postMessage.mock.calls[0][0];
		expect(message.html).toBe(settings.html);
		send(frame, { type: 'paginated', token: 'wrong-token', pages: ['wrong'] });
		expect(document.querySelector('iframe')).toBe(frame);
		send(frame, { type: 'paginated', token: message.token, pages: ['wrong'] }, window);
		expect(document.querySelector('iframe')).toBe(frame);
		send(frame, { type: 'paginated', token: message.token, pages: ['page one', 'page two'], styles: '.page {}' });
		expect((await promise).pages).toEqual(['page one', 'page two']);
		expect(settings).toEqual(original);
	});

	it('measures with the shared preview reset before theme and user styles', async ()=>{
		const baseStyles = ':where(body) { line-height: 1; } * { box-sizing: border-box; }';
		const promise = paginateAutomatically({ ...settings, baseStyles });
		const frame = document.querySelector('iframe');
		frame.contentWindow.postMessage = jest.fn();
		send(frame, { type: 'pagination-ready' });
		await Promise.resolve();
		const message = frame.contentWindow.postMessage.mock.calls[0][0];
		expect(message.css).toBe(`${baseStyles}\n${settings.css}`);
		expect(message.html).toBe(settings.html);
		send(frame, { type: 'paginated', token: message.token, pages: ['complete stat block'], styles: message.css });
		expect((await promise).pages).toEqual(['complete stat block']);
	});

	it('cancels stale layouts and removes their iframe', async ()=>{
		const controller = new AbortController();
		const promise = paginateAutomatically({ ...settings, signal: controller.signal });
		controller.abort();
		await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('propagates layout errors and cleans up', async ()=>{
		const promise = paginateAutomatically(settings);
		const frame = document.querySelector('iframe');
		frame.contentWindow.postMessage = jest.fn();
		send(frame, { type: 'pagination-ready' });
		await Promise.resolve();
		const { token } = frame.contentWindow.postMessage.mock.calls[0][0];
		send(frame, { type: 'pagination-error', token, message: 'Invalid layout' });
		await expect(promise).rejects.toThrow('Invalid layout');
	});

	it('times out instead of keeping a stalled layout alive', async ()=>{
		jest.useFakeTimers();
		const promise = paginateAutomatically(settings);
		jest.advanceTimersByTime(60000);
		await expect(promise).rejects.toThrow('timed out');
		expect(document.querySelector('iframe')).toBeNull();
	});

	it('keeps columnSplit as a column break and suppresses redundant right-column splits', async ()=>{
		const controller = new AbortController();
		const promise = paginateAutomatically({ ...settings, signal: controller.signal });
		const frame = document.querySelector('iframe');
		expect(frame.srcdoc).toContain('break-after: column !important');
		expect(frame.srcdoc).toContain('data-column-split-suppressed');
		expect(frame.srcdoc).toContain('syncColumnSplits');
		expect(frame.srcdoc).toContain('clone.tagName === \'DD\'');
		controller.abort();
		await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('flows wide TOCs through page columns instead of nesting an unbreakable column spanner', async ()=>{
		const controller = new AbortController();
		const promise = paginateAutomatically({ ...settings, signal: controller.signal });
		const script = document.querySelector('iframe').srcdoc;
		expect(script).toContain('.page .toc { break-inside: auto !important; -webkit-column-break-inside: auto !important; }');
		expect(script).toContain('.page .toc.wide { column-span: none !important; columns: auto !important; width: auto !important; }');
		expect(script).toContain('.page .toc li { break-inside: avoid; -webkit-column-break-inside: avoid; }');
		expect(script).toContain('.page .toc :is(h3, h4) { break-after: auto !important; -webkit-column-break-after: auto !important; }');
		controller.abort();
		await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
	});
});
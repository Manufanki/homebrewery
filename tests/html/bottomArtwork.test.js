import globalJsdom from 'jsdom-global';
import { bottomArtworkSpace, normalizePageArtwork, measureArtworkHeights, paginateAutomatically } from '../../client/homebrew/brewRenderer/automaticPagination.js';

test.each(['topArtwork', 'bottomArtwork'])('normalizes image-level %s without losing prose or image dimensions', (keyword)=>{
	const cleanup = globalJsdom(`<main><p>Before</p><p data-hb-block="3" data-hb-src="125"><img class="wide ${keyword}" src="art.png" style="width:680px;height:268px"></p><p>After</p></main>`);
	try {
		const source = document.querySelector('main');
		normalizePageArtwork(source);
		normalizePageArtwork(source);
		expect(source.querySelectorAll(`div.${keyword}.wide`)).toHaveLength(1);
		expect(source.querySelector(`.${keyword} img`).getAttribute('style')).toBe('width:680px;height:268px');
		expect(source.querySelector(`.${keyword}`).dataset.hbBlock).toBe('3');
		expect(source.querySelector(`.${keyword}`).dataset.hbSrc).toBe('125');
		expect(source.querySelectorAll('p')).toHaveLength(2);
		expect(source.textContent).toBe('BeforeAfter');
	} finally {
		cleanup();
	}
});

test('bottom artwork reserves full-width proportional height and text clearance', ()=>{
	expect(bottomArtworkSpace(680, [{ width: 1276, height: 771 }])).toBeCloseTo(422.8777, 3);
	expect(bottomArtworkSpace(340, [{ width: 100, height: 50 }])).toBe(182);
	expect(bottomArtworkSpace(340, [])).toBe(0);
});

test('measureArtworkHeights stores offsetHeight in dataset.artworkHeight', ()=>{
	const cleanup = globalJsdom(`<main><div class="bottomArtwork"><img src="art.png"></div><div class="topArtwork"><img src="art2.png"></div></main>`);
	try {
		const source = document.querySelector('main');
		// jsdom returns 0 for offsetHeight; just verify the attribute is written and doesn't throw
		measureArtworkHeights(source, { width: 816, padding: '48px 68px 48px 68px' }, '');
		expect(source.querySelector('.bottomArtwork').dataset.artworkHeight).toBeDefined();
		expect(source.querySelector('.topArtwork').dataset.artworkHeight).toBeDefined();
	} finally {
		cleanup();
	}
});

test.each(['topArtwork', 'bottomArtwork'])('%s reserves pre-measured height and shrinks text area', async (keyword)=>{
	const cleanup = globalJsdom('', { url: 'http://localhost:8000/', runScripts: 'outside-only' });
	const controller = new AbortController();
	const request = paginateAutomatically({ baseUrl: location.href, engineUrl: '/paged.js', signal: controller.signal });
	try {
		const frame = document.querySelector('iframe');
		const workerScript = frame.srcdoc.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1];
		const hooks = Object.fromEntries(['beforePageLayout', 'afterParsed', 'renderNode', 'onPageLayout', 'afterPageLayout', 'beforeParsed'].map((name)=>[name, { register: jest.fn() }]));
		let beforePreview;
		let measured;
		let released;
		let retryCount = 0;
		window.Paged = { Previewer : class {
			constructor() {
				this.chunker = { q: {}, hooks };
				this.hooks = { beforePreview: { register: (callback)=>{ beforePreview = callback; } } };
				this.initializeHandlers = ()=>{};
				this.polisher = { setup() {}, add() {} };
			}
			async preview(html) {
				beforePreview();
				const wrapper = document.createElement('div');
				wrapper.className = 'pagedjs_page_content';
				wrapper.innerHTML = html;
				document.body.append(wrapper);
				// jsdom cannot measure offsetHeight; simulate measureArtworkHeights result
				wrapper.querySelector(`.${keyword}`).dataset.artworkHeight = '268';
				const bounds = { top: 50, bottom: 1010, left: 68, right: 748, width: 680, height: 960, x: 68, y: 50 };
				const layout = { bounds, shouldBreak: ()=>false, hasOverflow: ()=>false, findOverflow: ()=>undefined };
				hooks.onPageLayout.register.mock.calls[0][0](wrapper, null, layout);
				layout.shouldBreak(wrapper);
				layout.shouldBreak(wrapper);
				measured = { bounds: layout.bounds, height: wrapper.style.height, marginTop: wrapper.style.marginTop };
				wrapper.querySelector(`.${keyword}`).remove();
				layout.hasOverflow(wrapper);
				released = { bounds: layout.bounds, height: wrapper.style.height, marginTop: wrapper.style.marginTop };
				const pageElement = document.createElement('div');
				pageElement.className = 'pagedjs_page';
				wrapper.before(pageElement);
				pageElement.appendChild(wrapper);
				const page = {
					element: pageElement, area: wrapper, wrapper,
					layoutMethod: { artworkReservedCount: 1, artworkBounds: bounds },
					async layout() {
						retryCount++;
						if(retryCount === 2) {
							expect(wrapper.style.height).toBe('960px');
							expect(pageElement.dataset.hbDeferArtwork).toBe('true');
							const deferred = document.createElement('div');
							deferred.className = keyword;
							deferred.dataset.artworkHeight = '268';
							expect(layout.shouldBreak(deferred)).toBe(true);
						}
						return retryCount;
					}
				};
				hooks.beforePageLayout.register.mock.calls[0][0](page);
				expect(await page.layout()).toBe(2);
				expect(pageElement.dataset.hbDeferArtwork).toBeUndefined();
				return { pages: [{ element: wrapper }] };
			}
		} };
		Object.defineProperties(window.HTMLImageElement.prototype, {
			complete      : { configurable: true, get: ()=>true },
			naturalWidth  : { configurable: true, get: ()=>680 },
			naturalHeight : { configurable: true, get: ()=>268 }
		});
		let finish;
		const finished = new Promise((resolve)=>{ finish = resolve; });
		window.postMessage = (message)=>{
			if(message.type === 'paginated' || message.type === 'pagination-error') finish(message);
		};
		window.eval(workerScript);
		window.dispatchEvent(new window.MessageEvent('message', { source : window, origin : location.origin, data   : {
			type     : 'paginate', token    : 'test', css      : '',
			html     : `<article class="hb-auto-source"><div class="columnWrapper"><p>Text before</p><p><img class="${keyword}" src="art.png"></p><p>Text after</p></div></article>`,
			geometry : { width: 816, height: 1056, padding: '48px 68px 48px 68px', columns: '2', gap: '24px' }
		} }));
		const result = await finished;
		// reserved = artworkHeight(268) + gap(12) = 280px
		expect(result.type).toBe('paginated');
		expect(measured.height).toBe('680px');
		expect(measured.bounds.height).toBe(680);
		expect(measured.bounds.top).toBe(keyword === 'topArtwork' ? 330 : 50);
		expect(measured.bounds.bottom).toBe(keyword === 'topArtwork' ? 1010 : 730);
		expect(measured.marginTop).toBe(keyword === 'topArtwork' ? '280px' : '0px');
		expect(released.height).toBe('960px');
		expect(released.marginTop).toBe('0px');
		expect(released.bounds).toMatchObject({ top: 50, bottom: 1010, height: 960 });
		expect(retryCount).toBe(2);
	} finally {
		controller.abort();
		await expect(request).rejects.toMatchObject({ name: 'AbortError' });
		cleanup();
	}
});
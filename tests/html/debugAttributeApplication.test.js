/**
 * Debug test to trace exactly what's happening with attribute application
 */

import globalJsdom from 'jsdom-global';
globalJsdom();
import safeHTML from '../../client/homebrew/brewRenderer/safeHTML';
import { hbfm } from 'marked-hbfm';

describe('Debug: Attribute Application in safeHTML', () => {
	test('Trace what happens when image attribute block has no position', () => {
		// Simulate first edit result: relative-positioned image with width/height
		const markdown = '![Image](img.png){width:200px,height:150px}';
		console.log('Markdown input:', markdown);

		// hbfm renders it
		const hbfmResult = hbfm.render(markdown);
		console.log('hbfm output:', hbfmResult);

		// safeHTML processes it
		const safeHTMLResult = safeHTML(hbfmResult);
		console.log('safeHTML output:', safeHTMLResult);

		// Parse the result to see what style was applied
		const holder = document.createElement('div');
		holder.innerHTML = safeHTMLResult;
		const img = holder.querySelector('img');

		console.log('Image element:', img);
		console.log('Image style attribute:', img.getAttribute('style'));
		console.log('Image computed width:', img.style.width);
		console.log('Image computed height:', img.style.height);
		console.log('Image computed position:', img.style.position);

		// The image should have width and height in inline style
		expect(img.style.width).toBeTruthy();
		expect(img.style.height).toBeTruthy();
	});

	test('Trace what happens when image has blendmode but no position', () => {
		const markdown = '![Image](img.png){width:200px,height:150px,blendmode:multiply}';
		console.log('\nMarkdown input:', markdown);

		const hbfmResult = hbfm.render(markdown);
		console.log('hbfm output:', hbfmResult);

		const safeHTMLResult = safeHTML(hbfmResult);
		console.log('safeHTML output:', safeHTMLResult);

		const holder = document.createElement('div');
		holder.innerHTML = safeHTMLResult;
		const img = holder.querySelector('img');

		console.log('Image style attribute:', img.getAttribute('style'));
		console.log('Image mix-blend-mode:', img.style.mixBlendMode);

		expect(img.style.width).toBeTruthy();
		expect(img.style.height).toBeTruthy();
		expect(img.style.mixBlendMode).toBe('multiply');
	});

	test('Trace editing flow: initial -> edit 1 -> edit 2', () => {
		// Initial
		let md = '![Image](img.png)';
		console.log('\n=== INITIAL ===');
		console.log('Markdown:', md);

		// First edit: add dimensions
		md = '![Image](img.png){width:100px,height:100px}';
		console.log('\n=== AFTER EDIT 1 (add dimensions) ===');
		console.log('Markdown:', md);

		let rendered = safeHTML(hbfm.render(md));
		let holder = document.createElement('div');
		holder.innerHTML = rendered;
		let img = holder.querySelector('img');
		console.log('Style:', img.getAttribute('style'));

		// Second edit: change dimensions
		md = '![Image](img.png){width:150px,height:150px}';
		console.log('\n=== AFTER EDIT 2 (change dimensions) ===');
		console.log('Markdown:', md);

		rendered = safeHTML(hbfm.render(md));
		holder = document.createElement('div');
		holder.innerHTML = rendered;
		img = holder.querySelector('img');
		console.log('Style:', img.getAttribute('style'));

		expect(img.style.width).toBe('150px');
		expect(img.style.height).toBe('150px');
	});
});

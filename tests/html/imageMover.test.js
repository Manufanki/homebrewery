import { moveImageInSource, findImageMarkup, blockEnd } from '../../client/homebrew/utils/imageMover.js';

const IMG = '![a](a.png){width:120px}';
const at = (text, needle)=>text.indexOf(needle);

describe('moveImageInSource', ()=>{
	const text = `# Title\n\nFirst paragraph.\n\n${IMG}\n\nSecond paragraph.\n\nThird paragraph.\n`;

	test('moves a standalone image after a later block', ()=>{
		const out = moveImageInSource(text, { srcOffset: at(text, IMG), src: 'a.png', targetOffset: at(text, 'Second'), placement: 'after' });
		expect(out).toBe(`# Title\n\nFirst paragraph.\n\nSecond paragraph.\n\n${IMG}\n\nThird paragraph.\n`);
	});

	test('moves a standalone image before an earlier block', ()=>{
		const out = moveImageInSource(text, { srcOffset: at(text, IMG), src: 'a.png', targetOffset: at(text, 'First'), placement: 'before' });
		expect(out).toBe(`# Title\n\n${IMG}\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n`);
	});

	test('moves after the last block of the document', ()=>{
		const out = moveImageInSource(text, { srcOffset: at(text, IMG), src: 'a.png', targetOffset: at(text, 'Third'), placement: 'after' });
		expect(out).toBe(`# Title\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n\n${IMG}\n`);
	});

	test('after a heading without a blank line following it', ()=>{
		const t = `# Title\nBody text.\n\n${IMG}\n`;
		const out = moveImageInSource(t, { srcOffset: at(t, IMG), src: 'a.png', targetOffset: 0, placement: 'after' });
		expect(out).toBe(`# Title\n\n${IMG}\n\nBody text.\n`);
	});

	test('dropping on its own block or right next to it is a no-op', ()=>{
		const srcOffset = at(text, IMG);
		expect(moveImageInSource(text, { srcOffset, src: 'a.png', targetOffset: srcOffset, placement: 'before' })).toBe(text);
		expect(moveImageInSource(text, { srcOffset, src: 'a.png', targetOffset: srcOffset, placement: 'after' })).toBe(text);
		const back = moveImageInSource(text, { srcOffset, src: 'a.png', targetOffset: at(text, 'First'), placement: 'after' });
		expect(back).toBe(text);
	});

	test('keeps the image inside the same page when dropped after the last block before \\page', ()=>{
		const t = `${IMG}\n\nPage one end.\n\\page\nPage two.\n`;
		const out = moveImageInSource(t, { srcOffset: 0, src: 'a.png', targetOffset: at(t, 'Page one'), placement: 'after' });
		expect(out).toBe(`Page one end.\n\n${IMG}\n\\page\nPage two.\n`);
	});

	test('moves an inline image out of a paragraph', ()=>{
		const t = `Text with ${IMG} inside.\n\nOther.\n`;
		const out = moveImageInSource(t, { srcOffset: 0, src: 'a.png', targetOffset: at(t, 'Other'), placement: 'after' });
		expect(out).toBe(`Text with inside.\n\nOther.\n\n${IMG}\n`);
	});

	test('treats a mustache block as one target', ()=>{
		const t = `${IMG}\n\n{{note\n##### Note\n\nBody\n}}\n\nAfter.\n`;
		const out = moveImageInSource(t, { srcOffset: 0, src: 'a.png', targetOffset: at(t, '{{note'), placement: 'after' });
		expect(out).toBe(`{{note\n##### Note\n\nBody\n}}\n\n${IMG}\n\nAfter.\n`);
	});

	test('picks the image with the matching src in a block holding several', ()=>{
		const t = '![x](x.png) ![y](y.png)\n\nEnd.\n';
		const out = moveImageInSource(t, { srcOffset: 0, src: 'y.png', targetOffset: at(t, 'End'), placement: 'after' });
		expect(out).toBe('![x](x.png)\n\nEnd.\n\n![y](y.png)\n');
	});

	test('moves raw html img tags', ()=>{
		const t = '<img src="h.png" style="width: 10px">\n\nEnd.\n';
		const out = moveImageInSource(t, { srcOffset: 0, src: 'h.png', targetOffset: at(t, 'End'), placement: 'after' });
		expect(out).toBe('End.\n\n<img src="h.png" style="width: 10px">\n');
	});

	test('returns the text unchanged for unknown images or targets', ()=>{
		expect(moveImageInSource(text, { srcOffset: 0, src: 'a.png', targetOffset: null, placement: 'after' })).toBe(text);
		expect(moveImageInSource('No images here.', { srcOffset: 0, src: 'a.png', targetOffset: 0, placement: 'after' })).toBe('No images here.');
	});
});

describe('helpers', ()=>{
	test('findImageMarkup includes the attribute block', ()=>{
		const t = `x\n\n${IMG}\n`;
		const found = findImageMarkup(t, 0, 'a.png');
		expect(t.slice(found.start, found.end)).toBe(IMG);
	});

	test('blockEnd stops at the end of the block', ()=>{
		const t = 'para line\nsecond line\n\nnext';
		expect(t.slice(0, blockEnd(t, 0))).toBe('para line\nsecond line');
	});
});

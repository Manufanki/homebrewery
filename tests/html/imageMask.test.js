import { applyImageMaskToSource, findMaskBlock, restyleMarkup } from '../../client/homebrew/utils/imageMask.js';
import { findImageMarkup } from '../../client/homebrew/utils/imageMover.js';
import { applyImageStyleToSource } from '../../client/homebrew/utils/imageStylePatcher.js';

const IMG = '![Theater](theatre.webp){width:120px,height:80px,blendmode:multiply}';
const doc = `Intro.\n\n${IMG}\n\nOutro.\n`;
const opts = (text, extra)=>({ srcOffset: text.indexOf('!['), src: 'theatre.webp', ...extra });

describe('applyImageMaskToSource', ()=>{
	test('wraps a standalone image in an edge mask like the snippet', ()=>{
		const out = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'edge', side: 'right' }, variant: 3 }));
		expect(out).toBe('Intro.\n\n{{imageMaskEdge3,--offset:10%,--rotation:270\n  ![Theater](theatre.webp){blendmode:multiply,height:100%}\n}}\n\nOutro.\n');
	});

	test('edge top/bottom use full width anchored to that side', ()=>{
		const top = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'edge', side: 'top' }, variant: 1 }));
		expect(top).toContain('{{imageMaskEdge1,--offset:10%,--rotation:180\n  ![Theater](theatre.webp){blendmode:multiply,width:100%,top:0%}\n}}');
		const bottom = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'edge', side: 'bottom' }, variant: 6 }));
		expect(bottom).toContain('{{imageMaskEdge6,--offset:10%,--rotation:0\n  ![Theater](theatre.webp){blendmode:multiply,width:100%,bottom:0%}\n}}');
	});

	test('wraps in a corner mask with the snippet offsets', ()=>{
		const out = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'corner', y: 'bottom', x: 'right' }, variant: 10 }));
		expect(out).toContain('{{imageMaskCorner10,--offsetX:50%,--offsetY:-50%,--rotation:0\n  ![Theater](theatre.webp){blendmode:multiply,height:100%}\n}}');
		const tl = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'corner', y: 'top', x: 'left' }, variant: 2 }));
		expect(tl).toContain('{{imageMaskCorner2,--offsetX:-50%,--offsetY:50%,--rotation:0');
	});

	test('changing the side of an existing mask keeps its shape and replaces the block', ()=>{
		const masked = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'edge', side: 'right' }, variant: 4 }));
		const out = applyImageMaskToSource(masked, opts(masked, { srcOffset: masked.indexOf('{{'), mask: { type: 'edge', side: 'top' } }));
		expect(out).toBe('Intro.\n\n{{imageMaskEdge4,--offset:10%,--rotation:180\n  ![Theater](theatre.webp){blendmode:multiply,width:100%,top:0%}\n}}\n\nOutro.\n');
	});

	test('switching edge -> corner picks a corner shape', ()=>{
		const masked = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'edge', side: 'left' }, variant: 4 }));
		const out = applyImageMaskToSource(masked, { srcOffset: masked.indexOf('{{'), src: 'theatre.webp', mask: { type: 'corner', y: 'top', x: 'right' }, variant: 30 });
		expect(out).toBe('Intro.\n\n{{imageMaskCorner30,--offsetX:50%,--offsetY:50%,--rotation:0\n  ![Theater](theatre.webp){blendmode:multiply,height:100%}\n}}\n\nOutro.\n');
	});

	test('shuffle changes only the shape number', ()=>{
		const masked = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'corner', y: 'top', x: 'left' }, variant: 2 }));
		const out = applyImageMaskToSource(masked, { srcOffset: masked.indexOf('{{'), src: 'theatre.webp', mask: { type: 'shuffle' }, variant: 17 });
		expect(out).toBe(masked.replace('imageMaskCorner2,', 'imageMaskCorner17,'));
		const random = applyImageMaskToSource(masked, { srcOffset: masked.indexOf('{{'), src: 'theatre.webp', mask: { type: 'shuffle' } });
		expect(random).toMatch(/imageMaskCorner(\d+),/);
		expect(random).not.toContain('imageMaskCorner2,');
	});

	test('removing the mask restores a plain image line and drops the mask sizing', ()=>{
		const masked = applyImageMaskToSource(doc, opts(doc, { mask: { type: 'edge', side: 'bottom' }, variant: 1 }));
		const out = applyImageMaskToSource(masked, { srcOffset: masked.indexOf('{{'), src: 'theatre.webp', mask: null });
		expect(out).toBe('Intro.\n\n![Theater](theatre.webp){blendmode:multiply}\n\nOutro.\n');
	});

	test('works on the snippet markup from example.md (with the trailing comment)', ()=>{
		const snippet = '{{imageMaskEdge3,--offset:10%,--rotation:270\n  ![The Roman Theater](http://localhost:8000/assets/roman_theatre.webp){height:100%}\n}}\n<!-- Use --offset to shift -->\n';
		const src = 'http://localhost:8000/assets/roman_theatre.webp';
		const flipped = applyImageMaskToSource(snippet, { srcOffset: 0, src, mask: { type: 'edge', side: 'bottom' } });
		expect(flipped).toBe('{{imageMaskEdge3,--offset:10%,--rotation:0\n  ![The Roman Theater](http://localhost:8000/assets/roman_theatre.webp){width:100%,bottom:0%}\n}}\n<!-- Use --offset to shift -->\n');
		const removed = applyImageMaskToSource(snippet, { srcOffset: 0, src, mask: null });
		expect(removed).toBe('![The Roman Theater](http://localhost:8000/assets/roman_theatre.webp)\n<!-- Use --offset to shift -->\n');
	});

	test('an inline image is taken out of its paragraph and masked after it', ()=>{
		const text = 'Text with ![i](i.png) inside.\n\nNext.\n';
		const out = applyImageMaskToSource(text, { srcOffset: 0, src: 'i.png', mask: { type: 'edge', side: 'left' }, variant: 2 });
		expect(out).toBe('Text with inside.\n\n{{imageMaskEdge2,--offset:10%,--rotation:90\n  ![i](i.png){height:100%}\n}}\n\nNext.\n');
	});

	test('html img tags get their inline style rewritten', ()=>{
		const text = '<img src="h.png" style="width: 50px; mix-blend-mode: multiply">\n';
		const out = applyImageMaskToSource(text, { srcOffset: 0, src: 'h.png', mask: { type: 'edge', side: 'left' }, variant: 1 });
		expect(out).toBe('{{imageMaskEdge1,--offset:10%,--rotation:90\n  <img src="h.png" style="mix-blend-mode: multiply; height: 100%">\n}}\n');
	});

	test('no-ops: unknown image, removing a mask that is not there', ()=>{
		expect(applyImageMaskToSource(doc, { srcOffset: 0, src: 'nope.png', mask: null })).toBe(doc);
		expect(applyImageMaskToSource('no image', { srcOffset: 0, src: 'x.png', mask: { type: 'edge', side: 'top' } })).toBe('no image');
	});
});

describe('helpers', ()=>{
	test('findMaskBlock only matches the block directly around the image', ()=>{
		const text = `{{imageMaskCorner5,--offsetX:50%\n  ${IMG}\n}}`;
		const block = findMaskBlock(text, findImageMarkup(text, 0, 'theatre.webp'));
		expect(block).toMatchObject({ start: 0, end: text.length, type: 'corner', variant: 5 });
		expect(findMaskBlock(doc, findImageMarkup(doc, 0, 'theatre.webp'))).toBeNull();
	});

	test('restyleMarkup removes the braces when no attributes remain', ()=>{
		expect(restyleMarkup('![a](a.png){height:100%}', (map)=>map.delete('height'))).toBe('![a](a.png)');
	});
});

describe('blend mode through the style patcher', ()=>{
	test('sets, changes and removes blendmode in the attribute block', ()=>{
		let text = '![a](a.png){width:10px}';
		text = applyImageStyleToSource(text, { styleString: 'blendmode: screen', srcOffset: 0, src: 'a.png' });
		expect(text).toBe('![a](a.png){width:10px,blendmode:screen}');
		text = applyImageStyleToSource(text, { styleString: 'blendmode: multiply', srcOffset: 0, src: 'a.png' });
		expect(text).toBe('![a](a.png){width:10px,blendmode:multiply}');
		text = applyImageStyleToSource(text, { styleString: 'blendmode: ', srcOffset: 0, src: 'a.png' });
		expect(text).toBe('![a](a.png){width:10px}');
	});
});

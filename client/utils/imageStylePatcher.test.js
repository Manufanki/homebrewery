/**
 * Test for imageStylePatcher.js
 * Verifies that image style changes are correctly patched back into markdown source
 */

import { applyImageStyleToSource, parseStyleString, styleToAttrMap, serializeAttrBlock, parseAttrBlock } from '../utils/imageStylePatcher.js';

describe('imageStylePatcher', () => {
	describe('parseStyleString', () => {
		it('should parse CSS style string into Map', () => {
			const styleStr = 'width: 134px; height: 210px; position: absolute';
			const result = parseStyleString(styleStr);
			expect(result.get('width')).toBe('134px');
			expect(result.get('height')).toBe('210px');
			expect(result.get('position')).toBe('absolute');
		});
	});

	describe('styleToAttrMap', () => {
		it('should convert CSS style to Homebrewery attribute map', () => {
			const styleStr = 'width: 134px; height: 210px; position: absolute; left: 441px; top: 442px';
			const result = styleToAttrMap(styleStr);
			expect(result.get('width')).toBe('134px');
			expect(result.get('height')).toBe('210px');
			expect(result.get('position')).toBe('absolute');
			expect(result.get('left')).toBe('441px');
			expect(result.get('top')).toBe('442px');
		});

		it('should convert mix-blend-mode to blendmode', () => {
			const styleStr = 'mix-blend-mode: multiply; width: 100px';
			const result = styleToAttrMap(styleStr);
			expect(result.get('blendmode')).toBe('multiply');
			expect(result.get('width')).toBe('100px');
		});
	});

	describe('serializeAttrBlock', () => {
		it('should serialize Map to Homebrewery attribute block format', () => {
			const map = new Map([
				['width', '134px'],
				['height', '210px'],
				['position', 'absolute'],
				['left', '441px'],
				['top', '442px']
			]);
			const result = serializeAttrBlock(map);
			expect(result).toBe('{width:134px,height:210px,position:absolute,left:441px,top:442px}');
		});
	});

	describe('parseAttrBlock', () => {
		it('should parse Homebrewery attribute block', () => {
			const block = '{width:134px,height:210px,position:absolute,left:441px,top:442px}';
			const result = parseAttrBlock(block);
			expect(result.get('width')).toBe('134px');
			expect(result.get('height')).toBe('210px');
			expect(result.get('position')).toBe('absolute');
		});

		it('should parse attribute block with blendmode', () => {
			const block = '{blendmode:multiply,width:134px}';
			const result = parseAttrBlock(block);
			expect(result.get('blendmode')).toBe('multiply');
			expect(result.get('width')).toBe('134px');
		});
	});

	describe('applyImageStyleToSource', () => {
		it('should add new attribute block to image without existing block', () => {
			const source = '![Die Eisenwache](assets/image.png)';
			const update = {
				styleString: 'width: 134px; height: 210px; position: absolute; left: 441px; top: 442px',
				srcOffset: 0,
				src: 'assets/image.png'
			};
			const result = applyImageStyleToSource(source, update);
			expect(result).toContain('{width:134px,height:210px,position:absolute,left:441px,top:442px}');
			expect(result).toMatch(/!\[Die Eisenwache\]\(assets\/image\.png\){width:/);
		});

		it('should replace existing attribute block', () => {
			const source = '![Image](img.png){width:100px}';
			const update = {
				styleString: 'width: 200px; height: 300px',
				srcOffset: 0,
				src: 'img.png'
			};
			const result = applyImageStyleToSource(source, update);
			expect(result).toContain('{width:200px,height:300px}');
			expect(result).not.toContain('width:100px');
		});

		it('should merge new styles with existing blendmode', () => {
			const source = '![Image](img.png){blendmode:multiply}';
			const update = {
				styleString: 'width: 200px; height: 300px',
				srcOffset: 0,
				src: 'img.png'
			};
			const result = applyImageStyleToSource(source, update);
			expect(result).toContain('blendmode:multiply');
			expect(result).toContain('width:200px');
			expect(result).toContain('height:300px');
		});

		it('should handle multiple images in source', () => {
			const source = `# Chapter 1
![First](img1.png)

Some text

![Second](img2.png){width:100px}`;
			const update = {
				styleString: 'width: 150px; height: 200px',
				srcOffset: source.indexOf('![Second]'),
				src: 'img2.png'
			};
			const result = applyImageStyleToSource(source, update);
			// First image should be untouched
			expect(result).toContain('![First](img1.png)\n\nSome text');
			// Second image should be updated
			expect(result).toContain('{width:150px,height:200px}');
		});

		it('should handle image with complex alt text', () => {
			const source = '![Die Eisenwache (Region Guide)](assets/lonelymountain-regionguide/image.png)';
			const update = {
				styleString: 'width: 134px; height: 210px; position: absolute; left: 441px; top: 442px',
				srcOffset: 0,
				src: 'assets/lonelymountain-regionguide/image.png'
			};
			const result = applyImageStyleToSource(source, update);
			expect(result).toContain('Die Eisenwache (Region Guide)');
			expect(result).toContain('{width:134px,height:210px,position:absolute,left:441px,top:442px}');
		});

		it('should return unchanged source if update is invalid', () => {
			const source = '![Image](img.png)';
			const result = applyImageStyleToSource(source, null);
			expect(result).toBe(source);
		});

		it('should return unchanged source if srcOffset is null', () => {
			const source = '![Image](img.png)';
			const update = {
				styleString: 'width: 100px',
				srcOffset: null,
				src: 'img.png'
			};
			const result = applyImageStyleToSource(source, update);
			expect(result).toBe(source);
		});
	});
});

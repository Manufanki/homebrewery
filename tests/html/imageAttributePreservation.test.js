/**
 * Test for attribute preservation and intelligent overwriting in image editor
 * Validates that dimensions/position are updated while other attributes like blendmode are preserved
 */

import { applyImageStyleToSource, parseAttrBlock, serializeAttrBlock } from '../../client/homebrew/utils/imageStylePatcher.js';

describe('Image Attribute Preservation & Overwriting', () => {
	test('Should preserve blendmode while updating dimensions', () => {
		const source = '![Alt](assets/img.png){width:680px,height:878px,blendmode:multiply}';
		const update = {
			styleString: 'width: 620px; height: 801px; position: relative',
			srcOffset: 0,
			src: 'assets/img.png'
		};

		const result = applyImageStyleToSource(source, update);

		// Verify dimensions are updated
		expect(result).toContain('width:620px');
		expect(result).toContain('height:801px');
		expect(result).toContain('position:relative');

		// Verify blendmode is preserved
		expect(result).toContain('blendmode:multiply');

		// Verify old dimensions are gone
		expect(result).not.toContain('width:680px');
		expect(result).not.toContain('height:878px');

		// Example expected output
		console.log('Result:', result);
	});

	test('Should add position and dimensions to image with only blendmode', () => {
		const source = '![Image](path.png){blendmode:screen}';
		const update = {
			styleString: 'width: 400px; height: 300px; position: absolute; left: 100px; top: 50px',
			srcOffset: 0,
			src: 'path.png'
		};

		const result = applyImageStyleToSource(source, update);

		expect(result).toContain('width:400px');
		expect(result).toContain('height:300px');
		expect(result).toContain('position:absolute');
		expect(result).toContain('left:100px');
		expect(result).toContain('top:50px');
		expect(result).toContain('blendmode:screen');

		console.log('Result:', result);
	});

	test('Should replace existing dimensions and position', () => {
		const source = '![Img](img.png){width:100px,height:100px,position:absolute,left:50px,top:50px,blendmode:multiply}';
		const update = {
			styleString: 'width: 200px; height: 150px; position: relative',
			srcOffset: 0,
			src: 'img.png'
		};

		const result = applyImageStyleToSource(source, update);

		// New dimensions should be there
		expect(result).toContain('width:200px');
		expect(result).toContain('height:150px');

		// Old dimensions should be gone
		expect(result).not.toContain('width:100px');
		expect(result).not.toContain('height:100px');

		// Position mode changed
		expect(result).toContain('position:relative');
		expect(result).not.toContain('position:absolute');

		// Old positioning should be gone
		expect(result).not.toContain('left:50px');
		expect(result).not.toContain('top:50px');

		// Blendmode preserved
		expect(result).toContain('blendmode:multiply');

		console.log('Result:', result);
	});

	test('Should handle images with no existing attributes', () => {
		const source = '![Image](path/to/image.png)';
		const update = {
			styleString: 'width: 300px; height: 250px; position: absolute; left: 10px; top: 20px',
			srcOffset: 0,
			src: 'path/to/image.png'
		};

		const result = applyImageStyleToSource(source, update);

		expect(result).toContain('{width:300px,height:250px,position:absolute,left:10px,top:20px}');
		expect(result).not.toContain(',,'); // No duplicate commas
		expect(result).not.toContain('{}'); // Not empty brackets

		console.log('Result:', result);
	});

	test('Should preserve all other attributes not related to styling', () => {
		const source = '![Alt](img.png){width:100px,height:100px,blendmode:lighten,data-custom:value,class:special}';
		const update = {
			styleString: 'width: 150px; height: 120px; position: relative',
			srcOffset: 0,
			src: 'img.png'
		};

		const result = applyImageStyleToSource(source, update);

		// Updated styles
		expect(result).toContain('width:150px');
		expect(result).toContain('height:120px');
		expect(result).toContain('position:relative');

		// Preserved attributes
		expect(result).toContain('blendmode:lighten');
		expect(result).toContain('data-custom:value');
		expect(result).toContain('class:special');

		console.log('Result:', result);
	});

	test('Should handle absolute to relative mode switch correctly', () => {
		const source = '![Image](img.png){width:200px,height:150px,position:absolute,left:100px,top:50px,blendmode:multiply}';
		const update = {
			styleString: 'width: 200px; height: 150px; position: relative',
			srcOffset: 0,
			src: 'img.png'
		};

		const result = applyImageStyleToSource(source, update);

		// Should have position:relative
		expect(result).toContain('position:relative');
		expect(result).not.toContain('position:absolute');

		// left and top should be removed when switching to relative
		expect(result).not.toContain('left:100px');
		expect(result).not.toContain('top:50px');

		// Blendmode preserved
		expect(result).toContain('blendmode:multiply');

		// Should have width and height
		expect(result).toContain('width:200px');
		expect(result).toContain('height:150px');

		console.log('Result:', result);
	});

	test('Parsing and serializing should round-trip correctly', () => {
		const originalBlock = '{width:200px,height:150px,position:absolute,left:100px,top:50px,blendmode:multiply}';
		const parsed = parseAttrBlock(originalBlock);

		expect(parsed.get('width')).toBe('200px');
		expect(parsed.get('height')).toBe('150px');
		expect(parsed.get('position')).toBe('absolute');
		expect(parsed.get('left')).toBe('100px');
		expect(parsed.get('top')).toBe('50px');
		expect(parsed.get('blendmode')).toBe('multiply');

		const serialized = serializeAttrBlock(parsed);
		const reparsed = parseAttrBlock(serialized);

		// All attributes should survive round-trip
		expect(reparsed.get('width')).toBe('200px');
		expect(reparsed.get('height')).toBe('150px');
		expect(reparsed.get('position')).toBe('absolute');
		expect(reparsed.get('left')).toBe('100px');
		expect(reparsed.get('top')).toBe('50px');
		expect(reparsed.get('blendmode')).toBe('multiply');

		console.log('Original:', originalBlock);
		console.log('Serialized:', serialized);
	});
});

/**
 * Test specifically for the re-edit bug that the user reported
 * After editing an image once, user should be able to edit it again without deleting attributes
 */

import { applyImageStyleToSource } from '../../client/homebrew/utils/imageStylePatcher.js';

describe('Re-Edit Bug Fix', () => {
	test('User can edit image twice in a row without deleting attributes', () => {
		// Start with no attributes
		let source = '![Die Eisenwache](assets/lonelymountain-regionguide/image-a339e8e75712.png)';
		console.log('Initial:', source);

		// FIRST EDIT: User resizes to 134x210 and sets absolute positioning at 441, 442
		let update1 = {
			styleString: 'width: 134px; height: 210px; position: absolute; left: 441px; top: 442px',
			srcOffset: 0,
			src: 'assets/lonelymountain-regionguide/image-a339e8e75712.png'
		};
		source = applyImageStyleToSource(source, update1);
		console.log('After edit 1:', source);

		expect(source).toContain('width:134px');
		expect(source).toContain('height:210px');
		expect(source).toContain('position:absolute');
		expect(source).toContain('left:441px');
		expect(source).toContain('top:442px');

		// Now simulate what hbfm/safeHTML would do:
		// The attribute block should be properly formatted and NOT cause conflicts
		expect(source).toContain('{width:134px,height:210px,position:absolute,left:441px,top:442px}');

		// SECOND EDIT: User clicks the image again and resizes to 150x220
		// This should work without the user needing to delete attributes
		let update2 = {
			styleString: 'width: 150px; height: 220px; position: absolute; left: 441px; top: 442px',
			srcOffset: 0,
			src: 'assets/lonelymountain-regionguide/image-a339e8e75712.png'
		};
		source = applyImageStyleToSource(source, update2);
		console.log('After edit 2:', source);

		// New dimensions should be there
		expect(source).toContain('width:150px');
		expect(source).toContain('height:220px');

		// Old dimensions should be GONE
		expect(source).not.toContain('width:134px');
		expect(source).not.toContain('height:210px');

		// Position should still be absolute
		expect(source).toContain('position:absolute');
		expect(source).toContain('left:441px');
		expect(source).toContain('top:442px');

		// THIRD EDIT: User switches to relative positioning and resizes
		let update3 = {
			styleString: 'width: 160px; height: 230px; position: relative',
			srcOffset: 0,
			src: 'assets/lonelymountain-regionguide/image-a339e8e75712.png'
		};
		source = applyImageStyleToSource(source, update3);
		console.log('After edit 3:', source);

		// New dimensions
		expect(source).toContain('width:160px');
		expect(source).toContain('height:230px');

		// For relative positioning, position:relative SHOULD be stored
		expect(source).toContain('position:relative');

		// left/top should be removed for relative positioning
		expect(source).not.toContain('left:441px');
		expect(source).not.toContain('top:442px');

		// FOURTH EDIT: User can edit again after switching to relative
		let update4 = {
			styleString: 'width: 170px; height: 240px; position: relative',
			srcOffset: 0,
			src: 'assets/lonelymountain-regionguide/image-a339e8e75712.png'
		};
		source = applyImageStyleToSource(source, update4);
		console.log('After edit 4:', source);

		expect(source).toContain('width:170px');
		expect(source).toContain('height:240px');
		expect(source).not.toContain('width:160px');

		console.log('✅ SUCCESS: User can edit image multiple times without issues!');
	});

	test('Image with blendmode can be edited multiple times', () => {
		let source = '![Image](img.png){blendmode:multiply}';
		console.log('Initial:', source);

		// First edit: add sizing
		let update1 = {
			styleString: 'width: 200px; height: 150px; position: relative',
			srcOffset: 0,
			src: 'img.png'
		};
		source = applyImageStyleToSource(source, update1);
		console.log('After edit 1:', source);

		expect(source).toContain('width:200px');
		expect(source).toContain('height:150px');
		expect(source).toContain('blendmode:multiply');
		expect(source).toContain('position:relative'); // Now stored explicitly

		// Second edit: change size
		let update2 = {
			styleString: 'width: 250px; height: 180px; position: relative',
			srcOffset: 0,
			src: 'img.png'
		};
		source = applyImageStyleToSource(source, update2);
		console.log('After edit 2:', source);

		expect(source).toContain('width:250px');
		expect(source).toContain('height:180px');
		expect(source).toContain('blendmode:multiply');
		expect(source).not.toContain('width:200px');

		console.log('✅ SUCCESS: Image with blendmode can be re-edited!');
	});
});

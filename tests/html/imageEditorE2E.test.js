/**
 * End-to-end test simulating the exact user bug scenario
 * User edits image → tries to edit again → should work (not need to delete attributes)
 */

import globalJsdom from 'jsdom-global';
globalJsdom();
import safeHTML from '../../client/homebrew/brewRenderer/safeHTML';
import { hbfm } from 'marked-hbfm';
import { applyImageStyleToSource } from '../../client/homebrew/utils/imageStylePatcher.js';

describe('End-to-End Image Re-Edit Scenario', () => {
	test('User can edit same image twice without deleting attributes', function() {
		// STEP 1: Initial markdown (no attributes)
		let brewText = '![Die Eisenwache](assets/lonelymountain-regionguide/image-a339e8e75712.png)';
		console.log('STEP 1 - Initial markdown:', brewText);

		// STEP 2: First edit - user resizes image
		console.log('\nSTEP 2 - First edit: width=134px, height=210px, position=absolute, left=441px, top=442px');
		const firstEdit = {
			styleString: 'width: 134px; height: 210px; position: absolute; left: 441px; top: 442px',
			srcOffset: 0,
			src: 'assets/lonelymountain-regionguide/image-a339e8e75712.png'
		};
		brewText = applyImageStyleToSource(brewText, firstEdit);
		console.log('Markdown after first edit:', brewText);

		// Verify the attribute block was added
		expect(brewText).toContain('{width:134px,height:210px,position:absolute,left:441px,top:442px}');
		
		// STEP 3: Render the markdown (simulating browser rendering)
		console.log('\nSTEP 3 - Rendering markdown through hbfm + safeHTML');
		const hbfmRendered = hbfm.render(brewText);
		console.log('hbfm output contains img tag:', hbfmRendered.includes('<img'));
		
		const safeHTMLRendered = safeHTML(hbfmRendered);
		console.log('After safeHTML:', safeHTMLRendered.substring(0, 200) + '...');
		
		// CRITICAL: Verify the inline style was applied by safeHTML (this is what the fix enables)
		const holder = document.createElement('div');
		holder.innerHTML = safeHTMLRendered;
		const image = holder.querySelector('img');
		
		expect(image).not.toBeNull();
		expect(image.style.width).toBe('134px');
		expect(image.style.height).toBe('210px');
		expect(image.style.position).toBe('absolute');
		expect(image.style.left).toBe('441px');
		expect(image.style.top).toBe('442px');
		console.log('✅ Styles correctly applied to image element');

		// STEP 4: User tries to edit again (the bug scenario)
		console.log('\nSTEP 4 - Second edit: width=150px, height=220px (resizing again)');
		const secondEdit = {
			styleString: 'width: 150px; height: 220px; position: absolute; left: 441px; top: 442px',
			srcOffset: 0,
			src: 'assets/lonelymountain-regionguide/image-a339e8e75712.png'
		};
		brewText = applyImageStyleToSource(brewText, secondEdit);
		console.log('Markdown after second edit:', brewText);

		// Verify the attributes were updated
		expect(brewText).toContain('{width:150px,height:220px,position:absolute,left:441px,top:442px}');
		expect(brewText).not.toContain('width:134px');

		// STEP 5: Render again (page refresh or re-render)
		console.log('\nSTEP 5 - Rendering updated markdown');
		const hbfmRendered2 = hbfm.render(brewText);
		const safeHTMLRendered2 = safeHTML(hbfmRendered2);

		const holder2 = document.createElement('div');
		holder2.innerHTML = safeHTMLRendered2;
		const image2 = holder2.querySelector('img');

		// CRITICAL: Verify the NEW styles are applied (not the old ones)
		expect(image2).not.toBeNull();
		expect(image2.style.width).toBe('150px');
		expect(image2.style.height).toBe('220px');
		expect(image2.style.position).toBe('absolute');
		console.log('✅ Updated styles correctly applied after second edit');

		// STEP 6: User can edit a third time (keep going to verify it's not just 2x)
		console.log('\nSTEP 6 - Third edit: width=160px, height=230px');
		const thirdEdit = {
			styleString: 'width: 160px; height: 230px; position: absolute; left: 441px; top: 442px',
			srcOffset: 0,
			src: 'assets/lonelymountain-regionguide/image-a339e8e75712.png'
		};
		brewText = applyImageStyleToSource(brewText, thirdEdit);
		expect(brewText).toContain('width:160px,height:230px');
		console.log('✅ Third edit also successful');

		console.log('\n✅✅✅ SUCCESS: User can edit image multiple times without issues! Bug is fixed!');
	});

	test('User can add blendmode while keeping other styles', function() {
		let brewText = '![Image](img.png){width:100px,height:100px}';
		
		// Edit to add blendmode
		const edit = {
			styleString: 'width: 100px; height: 100px; mix-blend-mode: multiply',
			srcOffset: 0,
			src: 'img.png'
		};
		brewText = applyImageStyleToSource(brewText, edit);
		
		// Both blendmode and sizing should be present
		expect(brewText).toContain('blendmode:multiply');
		expect(brewText).toContain('width:100px');
		expect(brewText).toContain('height:100px');
		
		// Render and verify both are applied
		const rendered = safeHTML(hbfm.render(brewText));
		const holder = document.createElement('div');
		holder.innerHTML = rendered;
		const image = holder.querySelector('img');
		
		expect(image.style.width).toBe('100px');
		expect(image.style.height).toBe('100px');
		expect(image.style.mixBlendMode).toBe('multiply');
		console.log('✅ Blendmode and sizing work together');
	});
});

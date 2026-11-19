import globalJsdom from 'jsdom-global';
globalJsdom();
import safeHTML from '../../client/homebrew/brewRenderer/safeHTML';
import { hbfm } from 'marked-hbfm';

test.each([
	'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
	'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference',
	'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter', 'add'
])('Image blendmode attribute: %s', function(mode) {
	const source = `![Artwork](assets/image.png) {width:319px,height:299px,blendmode: ${mode}}`;
	const rendered = safeHTML(hbfm.render(source));
	const holder = document.createElement('div');
	holder.innerHTML = rendered;
	const image = holder.querySelector('img');
	expect(image.style.width).toBe('319px');
	expect(image.style.height).toBe('299px');
	expect(image.style.mixBlendMode).toBe(mode === 'add' ? 'plus-lighter' : mode);
	expect(image.getAttribute('style')).not.toMatch(/(^|;)\s*blendmode:/);
	expect(safeHTML(rendered)).toBe(rendered);
});

test('Image blendmode alias preserves existing styles and ignores unsupported modes', function() {
	const rendered = safeHTML('<img style="width:319px; --HB_src:url(assets/image.png); blendmode:unknown; height:299px;">');
	expect(rendered).toContain('width:319px');
	expect(rendered).toContain('--HB_src:url(assets/image.png)');
	expect(rendered).toContain('height:299px');
	expect(rendered).not.toContain('blendmode');
});

test('Image blendmode alias is case-insensitive and works without a final semicolon', function() {
	expect(safeHTML('<img style="BLENDMODE: Multiply">')).toBe('<img style="mix-blend-mode:multiply">');
});

test('Image blendmode works with adjacent attributes and preserves surrounding prose', function() {
	const rendered = safeHTML(hbfm.render('![Artwork](assets/image.png){width:319px,height:299px,blendmode:multiply} Caption'));
	expect(rendered).toContain('mix-blend-mode:multiply');
	expect(rendered).toContain('Caption');
});

test('Image blendmode syntax in code remains literal', function() {
	const source = '`![Artwork](assets/image.png) {width:319px,height:299px,blendmode: multiply}`';
	expect(safeHTML(hbfm.render(source))).toContain('{width:319px,height:299px,blendmode: multiply}');
});

test('Image attribute block without blendmode applies styles correctly', function() {
	const source = `![Artwork](assets/image.png){width:134px,height:210px,position:absolute,left:441px,top:442px}`;
	const rendered = safeHTML(hbfm.render(source));
	const holder = document.createElement('div');
	holder.innerHTML = rendered;
	const image = holder.querySelector('img');
	expect(image.style.width).toBe('134px');
	expect(image.style.height).toBe('210px');
	expect(image.style.position).toBe('absolute');
	expect(image.style.left).toBe('441px');
	expect(image.style.top).toBe('442px');
});

test('Exit if no document', function() {
	const doc = document;
	document = undefined;

	const result = safeHTML('');

	document = doc;

	expect(result).toBe(null);
});

test('Javascript via href', function() {
	const source = `<a href="javascript:alert('This is a JavaScript injection via href attribute')">Click me</a>`;
	const rendered = safeHTML(source);
	expect(rendered).toBe('<a>Click me</a>');
});

test('Javascript via src', function() {
	const source = `<img src="javascript:alert('This is a JavaScript injection via src attribute')">`;
	const rendered = safeHTML(source);
	expect(rendered).toBe('<img>');
});

test('Javascript via form submit action', function() {
	const source = `<form action="javascript:alert('This is a JavaScript injection via action attribute')">\n<input type="submit" value="Submit">\n</form>`;
	const rendered = safeHTML(source);
	expect(rendered).toBe('<form>\n<input value=\"Submit\">\n</form>');
});

test('Javascript via inline event handler - onClick', function() {
	const source = `<div style="background-color: red; color: white; width: 100px; height: 100px;" onclick="alert('This is a JavaScript injection via inline event handler')">\nClick me\n</div>`;
	const rendered = safeHTML(source);
	expect(rendered).toBe('<div style=\"background-color: red; color: white; width: 100px; height: 100px;\">\nClick me\n</div>');
});

test('Javascript via inline event handler - onMouseOver', function() {
	const source = `<div onmouseover="alert('This is a JavaScript injection via inline event handler')">Hover over me</div>`;
	const rendered = safeHTML(source);
	expect(rendered).toBe('<div>Hover over me</div>');
});

test('Javascript via multiple inline event handlers - onClick + onMouseOver', function() {
	const source = `<div onclick="alert('This is a JavaScript injection via inline event handler')" onmouseover="alert('This is a JavaScript injection via inline event handler')">Hover over or Click me</div>`;
	const rendered = safeHTML(source);
	expect(rendered).toBe('<div>Hover over or Click me</div>');
});

test('Javascript via data attribute', function() {
	const source = `<div data-code="javascript:alert('This is a JavaScript injection via data attribute')">Test</div>`;
	const rendered = safeHTML(source);
	expect(rendered).toBe('<div>Test</div>');
});

test('Javascript via event delegation', function() {
	const source = `<div id="parent"><button id="child">Click me</button></div><script>document.getElementById('parent').addEventListener('click', function(event) {if (event.target.id === 'child') {console.log('This is JavaScript executed via event delegation');}});</script>`;
	const rendered = safeHTML(source);
	expect(rendered).toBe('<div id="parent"><button id="child">Click me</button></div>');
});




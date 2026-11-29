import { applyImageStyleToSource, mergeInlineStyles } from '../../client/homebrew/utils/imageStylePatcher.js';

describe('mergeInlineStyles (HTML style attribute helper)', ()=>{
	it('merges properties from incoming into empty existing', ()=>{
		expect(mergeInlineStyles('', 'width: 200px; height: 100px')).toBe('width: 200px; height: 100px');
	});

	it('overrides an existing property with a new value', ()=>{
		expect(mergeInlineStyles('width: 100px; height: 50px', 'width: 200px')).toBe('width: 200px; height: 50px');
	});

	it('preserves unrelated existing properties', ()=>{
		expect(mergeInlineStyles('color: red; width: 100px', 'width: 200px; position: absolute'))
			.toBe('color: red; width: 200px; position: absolute');
	});

	it('handles empty incoming gracefully', ()=>{
		expect(mergeInlineStyles('width: 100px', '')).toBe('width: 100px');
	});
});

describe('applyImageStyleToSource — Homebrewery attribute block format', ()=>{
	describe('Markdown image patching', ()=>{
		it('adds a compact attribute block to a plain markdown image', ()=>{
			const src = '![Alt text](image.png)';
			const result = applyImageStyleToSource(src, { styleString: 'width: 200px', srcOffset: 0, src: 'image.png' });
			expect(result).toBe('![Alt text](image.png){width:200px}');
		});

		it('adds multiple properties in compact comma-separated format', ()=>{
			const src = '![Alt](img.png)';
			const result = applyImageStyleToSource(src, {
				styleString : 'width: 134px; height: 210px; position: absolute; left: 441px; top: 442px',
				srcOffset   : 0,
				src         : 'img.png',
			});
			expect(result).toBe('![Alt](img.png){width:134px,height:210px,position:absolute,left:441px,top:442px}');
		});

		it('updates an existing width property in an attribute block', ()=>{
			const src = '![Alt](img.png){width:100px}';
			const result = applyImageStyleToSource(src, { styleString: 'width: 300px', srcOffset: 0, src: 'img.png' });
			expect(result).toBe('![Alt](img.png){width:300px}');
		});

		it('preserves non-style attributes like blendmode when merging', ()=>{
			const src = '![Die Eisenwache](image.png){blendmode:multiply}';
			const result = applyImageStyleToSource(src, {
				styleString : 'width: 134px; height: 210px; position: absolute; left: 441px; top: 442px',
				srcOffset   : 0,
				src         : 'image.png',
			});
			expect(result).toBe('![Die Eisenwache](image.png){blendmode:multiply,width:134px,height:210px,position:absolute,left:441px,top:442px}');
		});

		it('preserves surrounding text when patching markdown image', ()=>{
			const src = 'Before\n![Alt](img.png)\nAfter';
			const result = applyImageStyleToSource(src, { styleString: 'width: 200px', srcOffset: 7, src: 'img.png' });
			expect(result).toBe('Before\n![Alt](img.png){width:200px}\nAfter');
		});

		it('replaces only the changed property in an existing multi-entry block', ()=>{
			const src = '![x](x.png){blendmode:multiply,width:100px,height:50px}';
			const result = applyImageStyleToSource(src, { styleString: 'width: 200px', srcOffset: 0, src: 'x.png' });
			expect(result).toBe('![x](x.png){blendmode:multiply,width:200px,height:50px}');
		});
	});

	describe('HTML img tag patching', ()=>{
		it('adds a style attribute to an img tag without one', ()=>{
			const src = '<img src="test.png" />';
			const result = applyImageStyleToSource(src, { styleString: 'width: 300px', srcOffset: 0, src: 'test.png' });
			expect(result).toContain('width: 300px');
			expect(result).toContain('style=');
		});

		it('updates an existing style attribute on an img tag', ()=>{
			const src = '<img src="test.png" style="width: 100px" />';
			const result = applyImageStyleToSource(src, { styleString: 'width: 300px', srcOffset: 0, src: 'test.png' });
			expect(result).toContain('width: 300px');
			expect(result).not.toContain('width: 100px');
		});

		it('merges new properties with existing ones on the img tag', ()=>{
			const src = '<img src="test.png" style="height: 50px" />';
			const result = applyImageStyleToSource(src, { styleString: 'width: 300px', srcOffset: 0, src: 'test.png' });
			expect(result).toContain('width: 300px');
			expect(result).toContain('height: 50px');
		});
	});

	describe('fallback / no-op cases', ()=>{
		it('returns unchanged text when image cannot be found', ()=>{
			const src = 'No image here at all.';
			const result = applyImageStyleToSource(src, { styleString: 'width: 100px', srcOffset: null, src: 'missing.png' });
			expect(result).toBe(src);
		});

		it('returns unchanged text when styleString is empty', ()=>{
			const src = '<img src="x.png" />';
			const result = applyImageStyleToSource(src, { styleString: '', srcOffset: 0, src: 'x.png' });
			expect(result).toBe(src);
		});
	});
});

describe('applyImageStyleToSource property removal', ()=>{
	test('empty values remove keys and leaving absolute drops left/top', ()=>{
		const text = '![a](a.png){blendmode:multiply,width:100px,position:absolute,left:10px,top:20px}';
		const out = applyImageStyleToSource(text, { styleString: 'width: 120px; height: 80px; position: ; left: ; top: ', srcOffset: 0, src: 'a.png' });
		expect(out).toBe('![a](a.png){blendmode:multiply,width:120px,height:80px}');
	});

	test('switching to a non-absolute position also drops left/top', ()=>{
		const text = '![a](a.png){position:absolute,left:10px,top:20px}';
		const out = applyImageStyleToSource(text, { styleString: 'position: relative', srcOffset: 0, src: 'a.png' });
		expect(out).toBe('![a](a.png){position:relative}');
	});

	test('removing every attribute removes the braces', ()=>{
		const text = 'x\n\n![a](a.png){position:absolute}\n\ny';
		const out = applyImageStyleToSource(text, { styleString: 'position: ', srcOffset: 0, src: 'a.png' });
		expect(out).toBe('x\n\n![a](a.png)\n\ny');
	});

	test('html img: empty values remove inline style properties', ()=>{
		const text = '<img src="a.png" style="width: 10px; position: absolute; left: 5px; top: 6px">';
		const out = applyImageStyleToSource(text, { styleString: 'position: ; left: ; top: ', srcOffset: 0, src: 'a.png' });
		expect(out).toBe('<img src="a.png" style="width: 10px">');
	});
});

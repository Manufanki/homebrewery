import { readStylePresets, styleId, STYLE_PRESETS_KEY } from '../../client/homebrew/editor/stylePresets.js';

describe('Style presets', ()=>{
	let values;
	let storage;
	beforeEach(()=>{
		values = {};
		storage = { getItem: (key)=>values[key], setItem: (key, value)=>{ values[key] = value; } };
	});
	test('normalizes file IDs from display names', ()=>{
		expect(styleId(' My Style ')).toBe('my-style');
	});
	test('preserves safe hyphenated IDs', ()=>{
		expect(styleId('adventures-in-middleearth')).toBe('adventures-in-middleearth');
	});
	test('rejects empty file names', ()=>{
		expect(()=>styleId(' ')).toThrow();
		expect(()=>styleId('***')).toThrow();
	});
	test('reports corrupted storage and filters invalid entries', ()=>{
		values[STYLE_PRESETS_KEY] = 'invalid';
		expect(()=>readStylePresets(storage)).toThrow();
		values[STYLE_PRESETS_KEY] = '[null,{"name":"X","css":""},{"name":2}]';
		expect(readStylePresets(storage)).toEqual([{ name: 'X', css: '' }]);
	});
});
import { bottomArtworkSpace } from '../../client/homebrew/brewRenderer/automaticPagination.js';

test('bottom artwork reserves full-width proportional height and text clearance', ()=>{
	expect(bottomArtworkSpace(680, [{ width: 1276, height: 771 }])).toBeCloseTo(422.8777, 3);
	expect(bottomArtworkSpace(340, [{ width: 100, height: 50 }])).toBe(182);
	expect(bottomArtworkSpace(340, [])).toBe(0);
});
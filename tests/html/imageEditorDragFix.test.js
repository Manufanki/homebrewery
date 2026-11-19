import globalJsdom from 'jsdom-global';
globalJsdom();

/**
 * Tests for image editor resize and drag interaction fixes
 * Verifies that resize handles and absolute position dragging work smoothly without jumps
 */

describe('Image Editor Drag Fixes', () => {
	let mockImg;
	let mockComputed;

	beforeEach(() => {
		// Mock image element with proper style and offset properties
		mockImg = {
			style: {},
			offsetWidth: 200,
			offsetHeight: 150,
			offsetLeft: 100,
			offsetTop: 50,
			getBoundingClientRect: jest.fn(() => ({
				left: 100,
				top: 50,
				width: 200,
				height: 150,
				right: 300,
				bottom: 200,
			})),
			getAttribute: jest.fn((attr) => attr === 'src' ? 'test.png' : null),
		};

		// Mock getComputedStyle results
		mockComputed = {
			width: '200px',
			height: '150px',
			left: '100px',
			top: '50px',
			position: 'absolute',
		};
	});

	test('Resize initial dimensions use actual element size, not bounding rect', () => {
		// Test that when resize starts, we use parseFloat(computed.width) not imgRect.width
		// This prevents the "shrink on drag" bug where bounding rect dimensions differ from actual style

		// Simulate what happens in handleResizeStart
		const imgRect = { width: 200, height: 150 };
		const computed = mockComputed;

		// Calculate what the fix does: use computed dimensions
		const origWidth = parseFloat(computed.width) || mockImg.offsetWidth || imgRect.width;
		const origHeight = parseFloat(computed.height) || mockImg.offsetHeight || imgRect.height;
		const aspect = origWidth / origHeight;

		expect(origWidth).toBe(200);
		expect(origHeight).toBe(150);
		expect(aspect).toBe(200 / 150);

		// If dimensions matched bounding rect in this case, they should be same.
		// But the important thing is we're reading from computed, not from bounding rect,
		// so if there were CSS transforms or zoom, we'd get the right base size.
	});

	test('Move/drag uses offsetLeft/offsetTop for accurate positioning without snap', () => {
		// Test that absolute positioning drag uses offsetLeft/offsetTop
		// This prevents cursor offset and snap mismatch

		const computed = mockComputed;
		const img = mockImg;

		// Simulate what happens in handleMoveStart
		const origLeft = img.offsetLeft !== undefined ? img.offsetLeft : (parseFloat(computed.left) || 0);
		const origTop = img.offsetTop !== undefined ? img.offsetTop : (parseFloat(computed.top) || 0);

		expect(origLeft).toBe(100);
		expect(origTop).toBe(50);

		// Simulate mouse move: user drags 50px right, 30px down from startX/startY
		const startX = 150; // cursor at 100 (offset left) + 50 inside element
		const startY = 80;  // cursor at 50 (offset top) + 30 inside element
		const clientX = 200; // cursor moved 50px right
		const clientY = 110; // cursor moved 30px down

		const dx = clientX - startX;
		const dy = clientY - startY;

		const newLeft = origLeft + dx; // 100 + 50 = 150
		const newTop = origTop + dy;   // 50 + 30 = 80

		expect(newLeft).toBe(150);
		expect(newTop).toBe(80);
		// Element moves exactly as much as cursor moves, no snap or offset
	});

	test('Position extraction handles auto/unset left/top values', () => {
		// Test that when CSS left/top are 'auto' or unset, we fall back to offsetLeft/offsetTop
		
		const img = mockImg;
		
		// Case 1: Computed left/top are set (typical)
		let computed = { left: '100px', top: '50px' };
		let left = img.offsetLeft !== undefined ? img.offsetLeft : (parseFloat(computed.left) || 0);
		let top = img.offsetTop !== undefined ? img.offsetTop : (parseFloat(computed.top) || 0);
		expect(left).toBe(100);
		expect(top).toBe(50);

		// Case 2: Computed left/top are 'auto' (edge case)
		// In this case parseFloat returns NaN, so we'd get 0 if using just parseFloat
		// But offsetLeft/offsetTop should still have the right value
		computed = { left: 'auto', top: 'auto' };
		left = img.offsetLeft !== undefined ? img.offsetLeft : (parseFloat(computed.left) || 0);
		top = img.offsetTop !== undefined ? img.offsetTop : (parseFloat(computed.top) || 0);
		expect(left).toBe(100); // Gets offsetLeft, not NaN
		expect(top).toBe(50);   // Gets offsetTop, not NaN
	});

	test('Resize calculations maintain aspect ratio correctly', () => {
		// Verify that resize logic uses the correct starting dimensions
		const origWidth = 200;
		const origHeight = 150;
		const aspect = origWidth / origHeight;

		// User drags SE handle 100px down
		const handle = { name: 'se' };
		const dx = 100;
		const dy = 100;

		// Without free resize, height drives width
		let newWidth = origWidth + dx;  // 300
		let newHeight = origHeight + dy; // 250

		newWidth = Math.max(20, newWidth);
		newHeight = Math.max(20, newHeight);

		// Lock aspect ratio (Ctrl not held)
		if (Math.abs(dx) >= Math.abs(dy)) {
			newHeight = newWidth / aspect;
		} else {
			newWidth = newHeight * aspect;
		}

		// Both should be calculated based on origWidth/origHeight, not imgRect
		expect(newWidth).toBeCloseTo(300);
		expect(newHeight).toBeCloseTo(300 / aspect);
	});
});

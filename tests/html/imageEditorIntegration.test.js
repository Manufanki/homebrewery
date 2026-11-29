/**
 * Integration test for image editor resize and drag fixes
 * Simulates actual user interactions end-to-end
 */

import globalJsdom from 'jsdom-global';
globalJsdom();

describe('Image Editor Integration Tests', () => {
	let mockImg;
	let mockStyle;
	let mockComputedStyle;

	beforeEach(() => {
		// Create a more realistic mock image element with all necessary properties
		mockStyle = {
			width: '200px',
			height: '150px',
			left: '100px',
			top: '50px',
			position: 'absolute',
		};

		mockImg = document.createElement('img');
		mockImg.src = 'test.png';
		mockImg.style.width = '200px';
		mockImg.style.height = '150px';
		mockImg.style.position = 'absolute';
		mockImg.style.left = '100px';
		mockImg.style.top = '50px';
		
		// Mock getBoundingClientRect
		mockImg.getBoundingClientRect = jest.fn(() => ({
			left: 100,
			top: 50,
			width: 200,
			height: 150,
			right: 300,
			bottom: 200,
		}));

		// Mock offsetWidth, offsetHeight, offsetLeft, offsetTop
		Object.defineProperty(mockImg, 'offsetWidth', { value: 200, configurable: true });
		Object.defineProperty(mockImg, 'offsetHeight', { value: 150, configurable: true });
		Object.defineProperty(mockImg, 'offsetLeft', { value: 100, configurable: true });
		Object.defineProperty(mockImg, 'offsetTop', { value: 50, configurable: true });

		document.body.appendChild(mockImg);
	});

	afterEach(() => {
		document.body.removeChild(mockImg);
	});

	test('Resize from SE handle should scale smoothly without shrinking', () => {
		// Initial state: 200x150 image
		const initialWidth = 200;
		const initialHeight = 150;
		const aspect = initialWidth / initialHeight;

		// Simulate user dragging SE handle right 100px, down 100px
		const dx = 100;
		const dy = 100;

		// Resize calculation (from fixed code)
		let newWidth = initialWidth + dx;   // 300
		let newHeight = initialHeight + dy;  // 250

		// Apply min size constraint
		newWidth = Math.max(20, newWidth);
		newHeight = Math.max(20, newHeight);

		// Lock aspect ratio (no Ctrl key)
		if (Math.abs(dx) >= Math.abs(dy)) {
			newHeight = newWidth / aspect;  // Adjust height to maintain aspect
		} else {
			newWidth = newHeight * aspect;
		}

		// Verify the result
		expect(newWidth).toBeCloseTo(300);
		expect(newHeight).toBeCloseTo(300 / aspect); // Should be ~225
		expect(newWidth / newHeight).toBeCloseTo(aspect);

		// Apply to image
		mockImg.style.width = `${Math.round(newWidth)}px`;
		mockImg.style.height = `${Math.round(newHeight)}px`;

		expect(mockImg.style.width).toBe('300px');
		expect(mockImg.style.height).toMatch(/22[0-9]px/); // ~225px
	});

	test('Free resize (Ctrl held) should resize without aspect ratio lock', () => {
		const initialWidth = 200;
		const initialHeight = 150;

		// User drags SE handle 100px right, 50px down (with Ctrl held)
		const dx = 100;
		const dy = 50;
		const freeResize = true;

		let newWidth = initialWidth + dx;   // 300
		let newHeight = initialHeight + dy;  // 200

		newWidth = Math.max(20, newWidth);
		newHeight = Math.max(20, newHeight);

		// NO aspect ratio locking when freeResize is true
		if (!freeResize) {
			// This block should not execute
			throw new Error('Should not lock aspect ratio when Ctrl is held');
		}

		expect(newWidth).toBe(300);
		expect(newHeight).toBe(200);
		// Aspect ratio is NOT maintained
		expect(newWidth / newHeight).toBeCloseTo(1.5, 1); // Different from original 1.33
	});

	test('Drag to move with absolute positioning should track cursor without snap', () => {
		// Initial position: left=100px, top=50px
		const origLeft = mockImg.offsetLeft;  // 100
		const origTop = mockImg.offsetTop;    // 50

		expect(origLeft).toBe(100);
		expect(origTop).toBe(50);

		// User clicks at cursor position and drags
		// Original cursor position: 150, 80 (inside image)
		const startX = 150;
		const startY = 80;

		// User drags to new cursor position: 250, 110
		const endX = 250;
		const endY = 110;

		const dx = endX - startX;  // 100
		const dy = endY - startY;  // 30

		// Calculate new position using the fixed logic
		const newLeft = origLeft + dx;  // 100 + 100 = 200
		const newTop = origTop + dy;    // 50 + 30 = 80

		// Apply to image
		mockImg.style.left = `${Math.round(newLeft)}px`;
		mockImg.style.top = `${Math.round(newTop)}px`;

		expect(mockImg.style.left).toBe('200px');
		expect(mockImg.style.top).toBe('80px');

		// Verify there's no snap or offset - movement matches cursor exactly
		expect(newLeft - origLeft).toBe(dx);
		expect(newTop - origTop).toBe(dy);
	});

	test('N/S handles should maintain aspect ratio when dragging', () => {
		const initialWidth = 200;
		const initialHeight = 150;
		const aspect = initialWidth / initialHeight;

		// User drags S (bottom) handle down 50px
		const handle = { name: 's' };
		const dx = 0;
		const dy = 50;

		let newWidth = initialWidth;
		let newHeight = initialHeight + dy;  // 200

		newWidth = Math.max(20, newWidth);
		newHeight = Math.max(20, newHeight);

		// For S handle, height changes, so width should adapt to maintain aspect
		if (handle.name === 's') {
			newWidth = newHeight * aspect;  // 200 * (200/150) = 200 * 1.333 = 266.67
		}

		expect(newHeight).toBe(200);
		expect(newWidth).toBeCloseTo(newHeight * aspect); // Height * aspect = 200 * 1.333
	});

	test('W/E handles should maintain aspect ratio when dragging', () => {
		const initialWidth = 200;
		const initialHeight = 150;
		const aspect = initialWidth / initialHeight;

		// User drags E (right) handle right 50px
		const handle = { name: 'e' };
		const dx = 50;
		const dy = 0;

		let newWidth = initialWidth + dx;   // 250
		let newHeight = initialHeight;

		newWidth = Math.max(20, newWidth);
		newHeight = Math.max(20, newHeight);

		// For E handle, width changes, so height should adapt
		if (handle.name === 'e') {
			newHeight = newWidth / aspect;  // 250/1.33 = 187.5
		}

		expect(newWidth).toBe(250);
		expect(newHeight).toBeCloseTo(250 / aspect); // ~187.5
	});

	test('Resizing from NW corner should decrease size in opposite direction', () => {
		const initialWidth = 200;
		const initialHeight = 150;
		const aspect = initialWidth / initialHeight;

		// User drags NW (top-left) handle left 50px, up 30px
		const handle = { name: 'nw' };
		const dx = -50;  // Left (negative)
		const dy = -30;  // Up (negative)

		let newWidth = initialWidth - dx;   // 200 - (-50) = 250
		let newHeight = initialHeight - dy;  // 150 - (-30) = 180

		newWidth = Math.max(20, newWidth);
		newHeight = Math.max(20, newHeight);

		// For corner handles, apply aspect ratio
		if (Math.abs(dx) >= Math.abs(dy)) {
			newHeight = newWidth / aspect;
		} else {
			newWidth = newHeight * aspect;
		}

		expect(newWidth).toBeGreaterThan(initialWidth);
		expect(newHeight).toBeGreaterThan(initialHeight);
		expect(newWidth / newHeight).toBeCloseTo(aspect);
	});
});

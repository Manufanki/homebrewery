import './imageEditor.less';
import React, { useState, useRef, useEffect, useCallback } from 'react';

const HANDLE_SIZE = 10;
const MIN_SIZE = 20;

const HANDLES = [
	{ name: 'nw', cursor: 'nwse-resize', x: 0, y: 0 },
	{ name: 'n',  cursor: 'ns-resize',   x: 0.5, y: 0 },
	{ name: 'ne', cursor: 'nesw-resize', x: 1, y: 0 },
	{ name: 'w',  cursor: 'ew-resize',   x: 0, y: 0.5 },
	{ name: 'e',  cursor: 'ew-resize',   x: 1, y: 0.5 },
	{ name: 'sw', cursor: 'nesw-resize', x: 0, y: 1 },
	{ name: 's',  cursor: 'ns-resize',   x: 0.5, y: 1 },
	{ name: 'se', cursor: 'nwse-resize', x: 1, y: 1 },
];

// Build an inline CSS style string for the image dimensions and position.
const buildStyleUpdate = (img, width, height, position, left, top)=>{
	const parts = [];
	if(width !== undefined && width !== null)
		parts.push(`width: ${Math.round(width)}px`);
	if(height !== undefined && height !== null)
		parts.push(`height: ${Math.round(height)}px`);
	if(position)
		parts.push(`position: ${position}`);
	if(position === 'absolute') {
		if(left !== undefined && left !== null) parts.push(`left: ${Math.round(left)}px`);
		if(top !== undefined && top !== null)   parts.push(`top: ${Math.round(top)}px`);
	}
	return parts.join('; ');
};

// Find the closest ancestor element that carries a source offset marker.
const getSourceOffset = (img)=>{
	let el = img;
	while(el) {
		const src = el.dataset && el.dataset.hbSrc;
		if(src !== undefined) return Number(src);
		el = el.parentElement;
	}
	return null;
};

// The ImageEditor renders inside the Frame (iframe) as a fixed-position overlay.
// It always renders a root div so ownerDocument is available for event registration.
const ImageEditor = ({ onImageStyleChange })=>{
	const [selectedImg, setSelectedImg] = useState(null);
	const [imgRect, setImgRect] = useState(null);
	const [positionMode, setPositionMode] = useState('relative');
	const [isDragging, setIsDragging] = useState(false);
	const [activeHandle, setActiveHandle] = useState(null);

	const dragState = useRef(null);
	const rootRef = useRef(null);
	const cleanupRef = useRef(null);

	const getDoc = useCallback(()=>rootRef.current && rootRef.current.ownerDocument, []);
	const getWin = useCallback(()=>{ const d = getDoc(); return d && d.defaultView; }, [getDoc]);

	// Recalculate the bounding rect for the selected image.
	// Guard against detached nodes (all zeros) which happen during re-renders.
	const updateRect = useCallback((img)=>{
		if(!img) return;
		const rect = img.getBoundingClientRect();
		if(rect.width === 0 && rect.height === 0 && rect.left === 0 && rect.top === 0) return;
		setImgRect({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
	}, []);

	// Register click listener once root div mounts.
	useEffect(()=>{
		const id = setTimeout(()=>{
			const doc = getDoc();
			if(!doc) return;

			const handleClick = (e)=>{
				if(e.target.closest && e.target.closest('.imageEditorOverlay')) return;
				const img = e.target.closest && e.target.closest('img');
				if(img) {
					e.preventDefault();
					e.stopPropagation();
					setSelectedImg(img);
					updateRect(img);
					const win = getWin();
					const computed = win && win.getComputedStyle(img);
					setPositionMode(computed && computed.position === 'absolute' ? 'absolute' : 'relative');
				} else {
					setSelectedImg(null);
					setImgRect(null);
				}
			};

			doc.addEventListener('click', handleClick, true);
			cleanupRef.current = ()=>doc.removeEventListener('click', handleClick, true);
		}, 0);

		return ()=>{
			clearTimeout(id);
			if(cleanupRef.current) {
				cleanupRef.current();
				cleanupRef.current = null;
			}
		};
	}, [getDoc, getWin, updateRect]);

	// Keep rect in sync on scroll / resize.
	useEffect(()=>{
		const doc = getDoc();
		if(!doc || !selectedImg) return;

		const sync = ()=>updateRect(selectedImg);
		const scrollTarget = doc.querySelector('.brewRenderer') || doc;
		scrollTarget.addEventListener('scroll', sync, { passive: true });
		const win = getWin();
		if(win) win.addEventListener('resize', sync);
		return ()=>{
			scrollTarget.removeEventListener('scroll', sync);
			if(win) win.removeEventListener('resize', sync);
		};
	}, [selectedImg, getDoc, getWin, updateRect]);

	// Apply changes: update inline style on the element and notify parent.
	// After committing to source, clear selection so the stale DOM ref is dropped.
	// The page will re-render with the new styles; the user can click again to re-select.
	const applyChanges = useCallback((img, { width, height, position, left, top })=>{
		if(width !== undefined)  img.style.width = `${Math.round(width)}px`;
		if(height !== undefined) img.style.height = `${Math.round(height)}px`;
		if(position)             img.style.position = position;
		if(position === 'absolute') {
			if(left !== undefined) img.style.left = `${Math.round(left)}px`;
			if(top !== undefined)  img.style.top = `${Math.round(top)}px`;
		}

		updateRect(img);

		if(onImageStyleChange) {
			const styleString = buildStyleUpdate(img, width, height, position, left, top);
			const srcOffset = getSourceOffset(img);
			onImageStyleChange({ styleString, srcOffset, src: img.getAttribute('src') });
			// Clear selection — the page will re-render with updated source, making the
			// current DOM node stale. The user can click the image again to re-select it.
			setSelectedImg(null);
			setImgRect(null);
		}
	}, [onImageStyleChange, updateRect]);

	// ----- Resize handle drag -----
	const handleResizeStart = useCallback((e, handle)=>{
		e.preventDefault();
		e.stopPropagation();
		if(!selectedImg || !imgRect) return;

		setActiveHandle(handle.name);
		setIsDragging(true);

		// Get actual element dimensions from style or computed style, not from bounding rect.
		// This ensures we resize from the true element size, not viewport-relative measurements.
		const win = getWin();
		const computed = win && win.getComputedStyle(selectedImg);
		const origWidth = parseFloat(computed && computed.width) || selectedImg.offsetWidth || imgRect.width;
		const origHeight = parseFloat(computed && computed.height) || selectedImg.offsetHeight || imgRect.height;

		dragState.current = {
			type       : 'resize',
			handle,
			startX     : e.clientX,
			startY     : e.clientY,
			origWidth,
			origHeight,
			aspect     : origWidth / origHeight,
		};
	}, [selectedImg, imgRect, getWin]);

	// ----- Move drag (absolute positioning mode) -----
	const handleMoveStart = useCallback((e)=>{
		if(!selectedImg || !imgRect || positionMode !== 'absolute') return;
		if(e.target.closest && (e.target.closest('.imageEditorHandle') || e.target.closest('.imageEditorToolbar'))) return;

		e.preventDefault();
		e.stopPropagation();
		setIsDragging(true);

		const win = getWin();
		const computed = win && win.getComputedStyle(selectedImg);
		// Use offsetLeft/offsetTop for accurate position relative to positioned ancestor,
		// or fall back to computed left/top (accounting for 'auto' values).
		const origLeft = selectedImg.offsetLeft !== undefined ? selectedImg.offsetLeft : (parseFloat(computed && computed.left) || 0);
		const origTop = selectedImg.offsetTop !== undefined ? selectedImg.offsetTop : (parseFloat(computed && computed.top) || 0);

		dragState.current = {
			type     : 'move',
			startX   : e.clientX,
			startY   : e.clientY,
			origLeft,
			origTop,
		};
	}, [selectedImg, imgRect, positionMode, getWin]);

	// Unified mousemove / mouseup for all drag operations.
	useEffect(()=>{
		const doc = getDoc();
		if(!isDragging || !doc) return;

		const handleMouseMove = (e)=>{
			const state = dragState.current;
			if(!state || !selectedImg) return;
			const dx = e.clientX - state.startX;
			const dy = e.clientY - state.startY;

			if(state.type === 'resize') {
				const h = state.handle;
				let newWidth = state.origWidth;
				let newHeight = state.origHeight;
				const freeResize = e.ctrlKey;

				if(h.name.includes('e')) newWidth = state.origWidth + dx;
				if(h.name.includes('w')) newWidth = state.origWidth - dx;
				if(h.name.includes('s')) newHeight = state.origHeight + dy;
				if(h.name.includes('n')) newHeight = state.origHeight - dy;

				newWidth  = Math.max(MIN_SIZE, newWidth);
				newHeight = Math.max(MIN_SIZE, newHeight);

				// Lock aspect ratio unless Ctrl is held.
				if(!freeResize) {
					if(h.name === 'n' || h.name === 's') {
						newWidth = newHeight * state.aspect;
					} else if(h.name === 'w' || h.name === 'e') {
						newHeight = newWidth / state.aspect;
					} else {
						if(Math.abs(dx) >= Math.abs(dy)) newHeight = newWidth / state.aspect;
						else                              newWidth = newHeight * state.aspect;
					}
				}

				selectedImg.style.width  = `${Math.round(newWidth)}px`;
				selectedImg.style.height = `${Math.round(newHeight)}px`;
				updateRect(selectedImg);
			}

			if(state.type === 'move') {
				selectedImg.style.left = `${Math.round(state.origLeft + dx)}px`;
				selectedImg.style.top  = `${Math.round(state.origTop + dy)}px`;
				updateRect(selectedImg);
			}
		};

		const handleMouseUp = ()=>{
			if(dragState.current && selectedImg) {
				const win = getWin();
				const computed = win && win.getComputedStyle(selectedImg);
				const width  = parseFloat(computed && computed.width);
				const height = parseFloat(computed && computed.height);
				// Use offsetLeft/offsetTop for accurate position values in absolute mode.
				const left   = positionMode === 'absolute' ? (selectedImg.offsetLeft !== undefined ? selectedImg.offsetLeft : parseFloat(computed && computed.left) || 0) : undefined;
				const top    = positionMode === 'absolute' ? (selectedImg.offsetTop !== undefined ? selectedImg.offsetTop : parseFloat(computed && computed.top) || 0) : undefined;
				applyChanges(selectedImg, { width, height, position: positionMode, left, top });
			}
			setIsDragging(false);
			setActiveHandle(null);
			dragState.current = null;
		};

		doc.addEventListener('mousemove', handleMouseMove);
		doc.addEventListener('mouseup', handleMouseUp);
		return ()=>{
			doc.removeEventListener('mousemove', handleMouseMove);
			doc.removeEventListener('mouseup', handleMouseUp);
		};
	}, [isDragging, selectedImg, positionMode, getDoc, getWin, applyChanges, updateRect]);

	// ----- Position mode toggle -----
	const togglePositionMode = useCallback(()=>{
		if(!selectedImg) return;
		const newMode = positionMode === 'relative' ? 'absolute' : 'relative';
		setPositionMode(newMode);

		if(newMode === 'absolute') {
			const rect = selectedImg.getBoundingClientRect();
			const parent = selectedImg.offsetParent || selectedImg.parentElement;
			const parentRect = parent ? parent.getBoundingClientRect() : { left: 0, top: 0 };
			applyChanges(selectedImg, {
				width    : rect.width,
				height   : rect.height,
				position : 'absolute',
				left     : rect.left - parentRect.left,
				top      : rect.top - parentRect.top,
			});
		} else {
			selectedImg.style.position = '';
			selectedImg.style.left = '';
			selectedImg.style.top = '';
			applyChanges(selectedImg, {
				width    : selectedImg.offsetWidth,
				height   : selectedImg.offsetHeight,
				position : 'relative',
			});
		}
	}, [selectedImg, positionMode, applyChanges]);

	// Always render root div so ownerDocument is accessible from the start.
	if(!selectedImg || !imgRect) {
		return <div className='imageEditorOverlay imageEditorOverlayHidden' ref={rootRef} />;
	}

	// Use fixed positioning so coordinates match getBoundingClientRect (viewport-relative).
	const boxStyle = {
		position      : 'fixed',
		left          : `${imgRect.left}px`,
		top           : `${imgRect.top}px`,
		width         : `${imgRect.width}px`,
		height        : `${imgRect.height}px`,
		pointerEvents : 'none',
	};

	return (
		<div className='imageEditorOverlay' ref={rootRef}>
			{/* Selection bounding box + handles + toolbar */}
			<div className='imageEditorSelection' style={boxStyle}>
				<div className='imageEditorToolbar' style={{ pointerEvents: 'auto' }}>
					<button
						className={`positionToggle ${positionMode}`}
						onClick={togglePositionMode}
						title={`Switch to ${positionMode === 'relative' ? 'absolute' : 'relative'} positioning`}
					>
						<i className={positionMode === 'absolute' ? 'fas fa-arrows-alt' : 'fas fa-align-justify'} />
						{positionMode === 'relative' ? ' Relative' : ' Absolute'}
					</button>
					<span className='sizeInfo'>
						{Math.round(imgRect.width)} x {Math.round(imgRect.height)}
					</span>
					<button className='deselectBtn' onClick={()=>{ setSelectedImg(null); setImgRect(null); }} title='Deselect image'>
						<i className='fas fa-times' />
					</button>
				</div>

				{HANDLES.map((handle)=>(
					<div
						key={handle.name}
						className={`imageEditorHandle ${handle.name}${activeHandle === handle.name ? ' active' : ''}`}
						style={{
							position      : 'absolute',
							left          : `calc(${handle.x * 100}% - ${HANDLE_SIZE / 2}px)`,
							top           : `calc(${handle.y * 100}% - ${HANDLE_SIZE / 2}px)`,
							width         : `${HANDLE_SIZE}px`,
							height        : `${HANDLE_SIZE}px`,
							cursor        : handle.cursor,
							pointerEvents : 'auto',
						}}
						onMouseDown={(e)=>handleResizeStart(e, handle)}
					/>
				))}
			</div>

			{/* Transparent move zone over the image (absolute mode only) */}
			{positionMode === 'absolute' && !isDragging && (
				<div
					className='imageEditorMoveZone'
					style={{ ...boxStyle, pointerEvents: 'auto', cursor: 'move' }}
					onMouseDown={handleMoveStart}
				/>
			)}

			{/* Full-viewport capture layer while dragging to prevent losing events */}
			{isDragging && <div className='imageEditorDragCapture' />}
		</div>
	);
};

export default ImageEditor;

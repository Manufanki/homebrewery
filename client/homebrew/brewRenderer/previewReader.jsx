import React, { useEffect, useRef, useState } from 'react';
import { previewSpeechSegments, highlightSpeechSegment, READING_HIGHLIGHT } from './readerText.js';
import createSpeechBuffer from './speechBuffer.js';
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE } from '../../../shared/kokoroVoices.js';
import './previewReader.less';

export default function PreviewReader({ pagesRef, ready, revision }) {
	const [mode, setMode] = useState('idle');
	const [status, setStatus] = useState('Kokoro');
	const [skip, setSkip] = useState(true);
	const [voice, setVoice] = useState(DEFAULT_KOKORO_VOICE);
	const [speed, setSpeed] = useState(1);
	const reader = useRef({ run: 0, chunks: [], index: 0, paused: false, selection: null, speed: 1 });

	function releaseAudio() {
		const state = reader.current;
		state.clearHighlight?.();
		state.clearHighlight = null;
		if(state.audio) {
			state.audio.onended = null;
			state.audio.onerror = null;
			state.audio.onplaying = null;
			state.audio.pause();
			state.audio = null;
		}
	}

	const stop = ()=>{
		const state = reader.current;
		state.run++;
		state.buffer?.close();
		state.buffer = null;
		state.paused = false;
		state.chunks = [];
		state.segments = [];
		releaseAudio();
		setMode('idle');
		setStatus('Kokoro');
	};

	useEffect(()=>{
		stop();
		reader.current.selection = null;
	}, [revision]);

	useEffect(()=>{
		if(!ready) return;
		const doc = pagesRef.current?.ownerDocument;
		if(!doc) return;
		const highlightStyle = doc.createElement('style');
		highlightStyle.textContent = `::highlight(${READING_HIGHLIGHT}) { background-color: #ffdf85; color: #202020; }`;
		doc.head.appendChild(highlightStyle);
		const capture = (event)=>{
			const root = pagesRef.current;
			if(!root?.contains(event.target)) return;
			const selection = doc.getSelection();
			let range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
			if(event.type === 'pointerup' && (!range || range.collapsed)) {
				if(doc.caretRangeFromPoint) range = doc.caretRangeFromPoint(event.clientX, event.clientY);
				else {
					const caret = doc.caretPositionFromPoint?.(event.clientX, event.clientY);
					if(caret) {
						range = doc.createRange();
						range.setStart(caret.offsetNode, caret.offset);
						range.collapse(true);
					}
				}
			}
			if(range && root.contains(range.startContainer) && root.contains(range.endContainer)) {
				stop();
				reader.current.selection = range;
				setStatus(range.collapsed ? 'From cursor' : 'Selection');
			}
		};
		doc.addEventListener('pointerup', capture);
		doc.addEventListener('keyup', capture);
		return ()=>{
			doc.removeEventListener('pointerup', capture);
			doc.removeEventListener('keyup', capture);
			stop();
			highlightStyle.remove();
		};
	}, [ready]);

	async function loadChunk(run) {
		const state = reader.current;
		if(run !== state.run) return;
		releaseAudio();
		if(state.index >= state.chunks.length) {
			stop();
			setStatus('Finished');
			return;
		}
		setMode(state.paused ? 'paused' : 'loading');
		setStatus(`Loading ${state.index + 1}/${state.chunks.length}`);
		try {
			const audio = await state.buffer.get(state.index);
			if(run !== state.run) return;
			state.audio = audio;
			state.audio.onplaying = ()=>{
				if(run === state.run && state.audio === audio && !audio.paused) state.clearHighlight = highlightSpeechSegment(pagesRef.current, state.segments[state.index]);
			};
			state.audio.onended = ()=>{
				if(run !== state.run) return;
				state.index++;
				loadChunk(run);
			};
			state.audio.onerror = ()=>{
				if(run !== state.run) return;
				stop();
				setStatus('Audio playback failed');
			};
			setStatus(`${state.index + 1}/${state.chunks.length}`);
			if(!state.paused) {
				await state.audio.play();
				if(run === state.run) setMode(state.paused ? 'paused' : 'playing');
			} else setMode('paused');
		} catch (error) {
			if(run !== state.run) return;
			if(state.paused && error.name === 'AbortError') return;
			stop();
			setStatus(error.message);
		}
	}

	const togglePlay = async ()=>{
		const state = reader.current;
		if(mode === 'playing' || mode === 'loading') {
			state.paused = true;
			state.audio?.pause();
			setMode('paused');
			return;
		}
		if(mode === 'paused') {
			state.paused = false;
			if(state.audio) {
				const run = state.run;
				setMode('loading');
				try {
					await state.audio.play();
					if(run === state.run) setMode(state.paused ? 'paused' : 'playing');
				} catch (error) {
					if(run !== state.run || (state.paused && error.name === 'AbortError')) return;
					stop();
					setStatus(error.message);
				}
			} else setMode('loading');
			return;
		}
		state.segments = previewSpeechSegments(pagesRef.current, state.selection, skip);
		state.chunks = state.segments.map((segment)=>segment.text);
		if(!state.chunks.length) {
			setStatus('No readable text');
			return;
		}
		state.index = 0;
		state.paused = false;
		pagesRef.current.ownerDocument.getSelection()?.removeAllRanges();
		state.buffer = createSpeechBuffer(state.chunks, voice);
		state.buffer.setSpeed(state.speed);
		loadChunk(++state.run);
	};

	const next = ()=>{
		const state = reader.current;
		state.index++;
		loadChunk(++state.run);
	};
	const preserveSelection = (event)=>{
		if(event.target.closest('button')) event.preventDefault();
	};
	const changeSkip = (event)=>{
		stop();
		setSkip(event.target.checked);
	};
	const changeVoice = (event)=>{
		stop();
		setVoice(event.target.value);
	};
	const changeSpeed = (event)=>{
		const value = Number(event.target.value);
		reader.current.speed = value;
		reader.current.buffer?.setSpeed(value);
		setSpeed(value);
	};

	const active = mode !== 'idle';
	return <div className='previewReader' role='group' aria-label='Kokoro preview reader' onMouseDown={preserveSelection}>
		<button type='button' title={mode === 'playing' || mode === 'loading' ? 'Pause' : 'Play'} aria-label={mode === 'playing' || mode === 'loading' ? 'Pause' : 'Play'} disabled={!ready} onClick={togglePlay}><i aria-hidden='true' className={`fas fa-${mode === 'playing' || mode === 'loading' ? 'pause' : 'play'}`} /></button>
		<button type='button' title='Stop' aria-label='Stop' disabled={!active} onClick={stop}><i aria-hidden='true' className='fas fa-stop' /></button>
		<button type='button' title='Next chunk' aria-label='Next chunk' disabled={!active} onClick={next}><i aria-hidden='true' className='fas fa-step-forward' /></button>
		<label><input type='checkbox' checked={skip} onChange={changeSkip} />Skip statblocks</label>
		<select aria-label='Kokoro voice' title='Kokoro voice and language' value={voice} onChange={changeVoice}>
			{KOKORO_VOICES.map((entry)=><option key={entry.id} value={entry.id}>{entry.name}</option>)}
		</select>
		<label className='speedControl' title='Playback speed (preserves pitch)'>Speed
			<input type='range' aria-label='Speech speed' min='0.5' max='2' step='0.05' value={speed} onChange={changeSpeed} />
			<output>{speed.toFixed(2)}x</output>
		</label>
		<span role='status' title={status}>{status}</span>
	</div>;
}
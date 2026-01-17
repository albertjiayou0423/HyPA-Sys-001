import React, { useEffect, useState, useRef } from 'react';
import { io, Socket } from 'socket.io-client';

const Player: React.FC = () => {
    const [socket, setSocket] = useState<Socket | null>(null);
    const [status, setStatus] = useState('等待连接...');
    const [content, setContent] = useState<string | null>(null);
    const [isEmergency, setIsEmergency] = useState(false);
    const [deviceId, setDeviceId] = useState('');
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const shoutAudioRef = useRef<HTMLAudioElement | null>(null);
    const peerRef = useRef<RTCPeerConnection | null>(null);

    useEffect(() => {
        let id = localStorage.getItem('pa_device_id');
        if (!id) {
            id = 'dev-' + Math.random().toString(36).slice(2, 10);
            localStorage.setItem('pa_device_id', id);
        }
        setDeviceId(id);

        const s = io(`http://${window.location.hostname}:3001`);

        s.on('connect', () => {
            setStatus('在线');
            s.emit('register', {
                type: 'player',
                name: localStorage.getItem('pa_device_name') || `大屏-${id.slice(-4)}`,
                id: id
            });
        });

        s.on('play', (data) => {
            handlePlay(data);
        });

        s.on('webrtc_signal', async (data) => {
            const { signal, from } = data;
            if (signal.type === 'offer') {
                if (peerRef.current) peerRef.current.close();

                const pc = new RTCPeerConnection();
                peerRef.current = pc;

                pc.ontrack = (event) => {
                    if (shoutAudioRef.current) {
                        shoutAudioRef.current.srcObject = event.streams[0];
                        shoutAudioRef.current.play();
                        setIsEmergency(true); // Shout has high priority
                        setContent("正在喊话...");
                    }
                };

                pc.onicecandidate = (event) => {
                    if (event.candidate) {
                        s.emit('webrtc_signal', { targetId: from, signal: { type: 'candidate', candidate: event.candidate }, from: id });
                    }
                };

                await pc.setRemoteDescription(new RTCSessionDescription(signal));
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                s.emit('webrtc_signal', { targetId: from, signal: answer, from: id });
            } else if (signal.type === 'candidate') {
                if (peerRef.current) {
                    await peerRef.current.addIceCandidate(new RTCIceCandidate(signal.candidate));
                }
            } else if (signal.type === 'stop') {
                stopShout();
            }
        });

        const stopShout = () => {
            if (peerRef.current) {
                peerRef.current.close();
                peerRef.current = null;
            }
            if (shoutAudioRef.current) {
                shoutAudioRef.current.srcObject = null;
            }
            setIsEmergency(false);
            setContent(null);
        };

        s.on('disconnect', () => setStatus('离线'));

        setSocket(s);
        return () => { s.disconnect(); };
    }, []);

    const handlePlay = (data: { type: string, content: any, priority: string }) => {
        const { type, content, priority } = data;

        if (priority === 'emergency') {
            setIsEmergency(true);
            if (audioRef.current) {
                audioRef.current.pause();
                audioRef.current.currentTime = 0;
            }
            window.speechSynthesis.cancel();
        }

        if (type === 'text' || type === 'tts') {
            setContent(content);
            if (type === 'tts') {
                const utterance = new SpeechSynthesisUtterance(content);
                utterance.onend = () => {
                    if (priority === 'emergency') setIsEmergency(false);
                    setContent(null);
                };
                window.speechSynthesis.speak(utterance);
            } else {
                setTimeout(() => {
                    setContent(null);
                    if (priority === 'emergency') setIsEmergency(false);
                }, 15000);
            }
        } else if (type === 'audio') {
            const url = content.startsWith('http') ? content : `http://${window.location.hostname}:3001${content}`;
            if (audioRef.current) {
                audioRef.current.src = url;
                audioRef.current.play().catch(e => console.error("Playback failed:", e));
                audioRef.current.onended = () => {
                    if (priority === 'emergency') setIsEmergency(false);
                };
            }
        }
    };

    return (
        <div className={`h-screen w-screen flex flex-col items-center justify-center transition-all duration-700 ${isEmergency ? 'bg-red-600 animate-pulse' : 'bg-slate-900'} text-white overflow-hidden`}>
            <div className="absolute top-6 left-6 flex items-center gap-3">
                <div className={`w-3 h-3 rounded-full ${status === '在线' ? 'bg-green-500' : 'bg-red-500'}`}></div>
                <span className="text-slate-400 font-mono text-sm">{deviceId} | {status}</span>
            </div>

            {isEmergency && (
                <div className="absolute top-20 text-6xl font-black tracking-widest text-white drop-shadow-2xl">
                    紧急广播 / EMERGENCY
                </div>
            )}

            <div className="container mx-auto px-10 text-center">
                {content ? (
                    <div className="bg-white/10 backdrop-blur-md p-16 rounded-3xl border border-white/20 shadow-2xl">
                         <h1 className="text-9xl font-bold leading-tight break-words">
                            {content}
                        </h1>
                    </div>
                ) : (
                    <div className="space-y-4 opacity-20">
                        <div className="text-5xl font-light">PA SYSTEM</div>
                        <div className="text-xl tracking-[1em]">系统运行中</div>
                    </div>
                )}
            </div>

            <div className="absolute bottom-8 text-slate-500 font-medium">
                {new Date().toLocaleTimeString()}
            </div>

            <audio ref={audioRef} className="hidden" />
            <audio ref={shoutAudioRef} className="hidden" />
        </div>
    );
};

export default Player;

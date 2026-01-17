import React, { useEffect, useState, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { Users, Volume2, MessageSquare, AlertTriangle, Clock, Plus, Trash2, Mic, MicOff, Layers, Edit2, Check, X } from 'lucide-react';

interface Device {
    id: string;
    name: string;
    socketId: string;
    ip: string;
}

interface Group {
    id: string;
    name: string;
    deviceIds: string[];
}

interface Schedule {
    id: string;
    name: string;
    cron: string;
    type: 'tts' | 'audio';
    content: string;
    targets: string[];
    enabled: boolean;
}

const Controller: React.FC = () => {
    const [socket, setSocket] = useState<Socket | null>(null);
    const [devices, setDevices] = useState<Device[]>([]);
    const [groups, setGroups] = useState<Group[]>([]);
    const [schedules, setSchedules] = useState<Schedule[]>([]);
    const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
    const [ttsText, setTtsText] = useState('');
    const [files, setFiles] = useState<any[]>([]);
    const [showGroupModal, setShowGroupModal] = useState(false);
    const [newGroupName, setNewGroupName] = useState('');
    const [isShouting, setIsShouting] = useState(false);

    // Schedule Editor
    const [showSchedModal, setShowSchedModal] = useState(false);
    const [editingSched, setEditingSched] = useState<Partial<Schedule>>({
        name: '', cron: '0 9 * * *', type: 'tts', content: '', targets: [], enabled: true
    });

    const peersRef = useRef<{ [key: string]: RTCPeerConnection }>({});
    const localStreamRef = useRef<MediaStream | null>(null);

    useEffect(() => {
        const s = io(`http://${window.location.hostname}:3001`);
        s.on('connect', () => {
            s.emit('register', { type: 'controller', id: 'admin-controller' });
        });

        s.on('device_list', (list) => {
            setDevices(list);
        });

        s.on('webrtc_signal', async (data) => {
            const { signal, from } = data;
            const pc = peersRef.current[from];
            if (pc) {
                if (signal.type === 'answer') {
                    await pc.setRemoteDescription(new RTCSessionDescription(signal));
                } else if (signal.type === 'candidate') {
                    await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
                }
            }
        });

        setSocket(s);
        fetchData();

        return () => { s.disconnect(); };
    }, []);

    const fetchData = async () => {
        const baseUrl = `http://${window.location.hostname}:3001/api`;
        try {
            const [f, g, s] = await Promise.all([
                fetch(`${baseUrl}/files`).then(r => r.json()),
                fetch(`${baseUrl}/groups`).then(r => r.json()),
                fetch(`${baseUrl}/schedules`).then(r => r.json())
            ]);
            setFiles(f);
            setGroups(g);
            setSchedules(s);
        } catch (e) {
            console.error("Failed to fetch data", e);
        }
    };

    const sendCommand = (type: string, content: any, priority = 'normal') => {
        if (!socket) return;
        socket.emit('command', {
            targets: selectedTargets.length > 0 ? selectedTargets : ['all'],
            type,
            content,
            priority
        });
    };

    const startShout = async () => {
        if (!socket) return;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            localStreamRef.current = stream;
            setIsShouting(true);

            let targetDeviceIds: string[] = [];
            if (selectedTargets.length === 0) {
                targetDeviceIds = devices.map(d => d.id);
            } else {
                selectedTargets.forEach(tId => {
                    const group = groups.find(g => g.id === tId);
                    if (group) {
                        targetDeviceIds.push(...group.deviceIds);
                    } else {
                        targetDeviceIds.push(tId);
                    }
                });
            }
            targetDeviceIds = [...new Set(targetDeviceIds)];

            for (const dId of targetDeviceIds) {
                const pc = new RTCPeerConnection();
                peersRef.current[dId] = pc;

                stream.getTracks().forEach(track => pc.addTrack(track, stream));

                pc.onicecandidate = (event) => {
                    if (event.candidate) {
                        socket.emit('webrtc_signal', { targetId: dId, signal: { type: 'candidate', candidate: event.candidate }, from: 'admin-controller' });
                    }
                };

                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);
                socket.emit('webrtc_signal', { targetId: dId, signal: offer, from: 'admin-controller' });
            }
        } catch (err) {
            console.error("Failed to start shout", err);
            alert("无法获取麦克风权限");
        }
    };

    const stopShout = () => {
        setIsShouting(false);
        if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach(track => track.stop());
            localStreamRef.current = null;
        }
        Object.keys(peersRef.current).forEach(id => {
            peersRef.current[id].close();
            if (socket) {
                socket.emit('webrtc_signal', { targetId: id, signal: { type: 'stop' }, from: 'admin-controller' });
            }
        });
        peersRef.current = {};
    };

    const toggleTarget = (id: string) => {
        setSelectedTargets(prev =>
            prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id]
        );
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files?.[0]) return;
        const formData = new FormData();
        formData.append('file', e.target.files[0]);
        await fetch(`http://${window.location.hostname}:3001/api/upload`, {
            method: 'POST',
            body: formData
        });
        fetchData();
    };

    const saveGroupsToServer = async (updatedGroups: Group[]) => {
        await fetch(`http://${window.location.hostname}:3001/api/groups`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updatedGroups)
        });
        setGroups(updatedGroups);
    };

    const createGroup = () => {
        if (!newGroupName) return;
        const newGroup = { id: 'grp-' + Date.now(), name: newGroupName, deviceIds: selectedTargets.filter(id => !id.startsWith('grp-')) };
        saveGroupsToServer([...groups, newGroup]);
        setNewGroupName('');
        setShowGroupModal(false);
    };

    const deleteGroup = (id: string) => {
        saveGroupsToServer(groups.filter(g => g.id !== id));
    };

    const saveSchedulesToServer = async (updatedSchedules: Schedule[]) => {
        await fetch(`http://${window.location.hostname}:3001/api/schedules`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updatedSchedules)
        });
        setSchedules(updatedSchedules);
    };

    const saveSchedule = () => {
        const id = editingSched.id || 'sched-' + Date.now();
        const newSched = { ...editingSched, id, targets: selectedTargets } as Schedule;
        const updated = editingSched.id
            ? schedules.map(s => s.id === editingSched.id ? newSched : s)
            : [...schedules, newSched];
        saveSchedulesToServer(updated);
        setShowSchedModal(false);
    };

    const deleteSchedule = (id: string) => {
        saveSchedulesToServer(schedules.filter(s => s.id !== id));
    };

    const toggleSchedule = (sched: Schedule) => {
        const updated = schedules.map(s => s.id === sched.id ? { ...s, enabled: !s.enabled } : s);
        saveSchedulesToServer(updated);
    };

    return (
        <div className="min-h-screen bg-slate-50 flex flex-col">
            <header className="bg-white border-b border-slate-200 px-8 py-4 flex justify-between items-center sticky top-0 z-10">
                <div className="flex items-center gap-3">
                    <div className="bg-blue-600 p-2 rounded-lg">
                        <Volume2 className="text-white" />
                    </div>
                    <h1 className="text-xl font-bold text-slate-800">PA 系统管理后台</h1>
                </div>
                <div className="flex gap-4">
                    <button
                        onMouseDown={startShout}
                        onMouseUp={stopShout}
                        onTouchStart={startShout}
                        onTouchEnd={stopShout}
                        className={`px-6 py-2 rounded-lg flex items-center gap-2 font-bold shadow-md transition-all active:scale-95 ${isShouting ? 'bg-orange-500 text-white animate-pulse' : 'bg-white text-orange-600 border border-orange-200'}`}
                    >
                        {isShouting ? <Mic size={20} /> : <MicOff size={20} />}
                        {isShouting ? '正在喊话 (松开结束)' : '按住喊话'}
                    </button>
                    <button
                        onClick={() => sendCommand('text', '紧急警报！请立刻撤离！', 'emergency')}
                        className="bg-red-600 hover:bg-red-700 text-white px-6 py-2 rounded-lg flex items-center gap-2 font-bold shadow-md transition-all active:scale-95"
                    >
                        <AlertTriangle size={20} /> 紧急广播
                    </button>
                </div>
            </header>

            <main className="flex-1 p-8 grid grid-cols-12 gap-8 max-w-[1600px] mx-auto w-full">
                {/* Left Column: Device & Groups */}
                <div className="col-span-12 lg:col-span-4 space-y-6">
                    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                        <div className="p-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                            <h2 className="font-bold text-slate-700 flex items-center gap-2">
                                <Users size={18} className="text-blue-500" /> 设备与分组
                            </h2>
                            <button
                                onClick={() => setShowGroupModal(true)}
                                className="text-xs bg-white border border-slate-200 px-2 py-1 rounded hover:bg-slate-50"
                            >
                                <Plus size={14} className="inline mr-1" /> 创建分组
                            </button>
                        </div>
                        <div className="p-4 space-y-4 max-h-[600px] overflow-y-auto">
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 block">全体</label>
                                <button
                                    onClick={() => setSelectedTargets([])}
                                    className={`w-full text-left px-4 py-3 rounded-xl border transition-all ${selectedTargets.length === 0 ? 'bg-blue-600 border-blue-600 text-white shadow-md shadow-blue-200' : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'}`}
                                >
                                    <div className="font-semibold">所有播放端</div>
                                    <div className="text-xs opacity-70">{devices.length} 台设备在线</div>
                                </button>
                            </div>

                            {groups.length > 0 && (
                                <div>
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 block">分组</label>
                                    <div className="space-y-2">
                                        {groups.map(g => (
                                            <div key={g.id} className="relative group">
                                                <button
                                                    onClick={() => toggleTarget(g.id)}
                                                    className={`w-full text-left px-4 py-3 rounded-xl border transition-all ${selectedTargets.includes(g.id) ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600'}`}
                                                >
                                                    <div className="font-semibold flex items-center gap-2"><Layers size={14}/> {g.name}</div>
                                                    <div className="text-xs opacity-70">{g.deviceIds.length} 台设备</div>
                                                </button>
                                                <button onClick={() => deleteGroup(g.id)} className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 p-2 text-red-400 hover:text-red-600 transition-opacity">
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 block">单个设备</label>
                                <div className="grid grid-cols-1 gap-2">
                                    {devices.map(d => (
                                        <button
                                            key={d.id}
                                            onClick={() => toggleTarget(d.id)}
                                            className={`text-left px-4 py-3 rounded-xl border transition-all ${selectedTargets.includes(d.id) ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-slate-200 text-slate-600'}`}
                                        >
                                            <div className="font-semibold truncate">{d.name}</div>
                                            <div className="text-[10px] opacity-70 font-mono">{d.ip}</div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </section>
                </div>

                {/* Right Column: Controls */}
                <div className="col-span-12 lg:col-span-8 space-y-6">
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                        <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
                            <Volume2 className="text-blue-600" /> 实时广播 (TTS / 文字)
                        </h2>
                        <div className="space-y-4">
                            <textarea
                                value={ttsText}
                                onChange={(e) => setTtsText(e.target.value)}
                                placeholder="在这里输入广播内容..."
                                className="w-full h-32 p-4 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none resize-none"
                            />
                            <div className="flex justify-end gap-3">
                                <button
                                    onClick={() => sendCommand('text', ttsText)}
                                    className="px-6 py-2 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50"
                                >
                                    仅显示文字
                                </button>
                                <button
                                    onClick={() => sendCommand('tts', ttsText)}
                                    className="px-8 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 shadow-lg shadow-blue-100 active:scale-95 transition-all"
                                >
                                    立即播放语音
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                        <div className="flex justify-between items-center mb-4">
                            <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                <MessageSquare className="text-purple-600" /> 音频库
                            </h2>
                            <label className="cursor-pointer bg-purple-50 text-purple-700 px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-purple-100 transition-colors">
                                <Plus size={16} className="inline mr-1" /> 上传
                                <input type="file" onChange={handleFileUpload} className="hidden" accept="audio/*" />
                            </label>
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 max-h-64 overflow-y-auto pr-2">
                            {files.map(f => (
                                <div key={f.name} className="group relative bg-slate-50 border border-slate-100 p-3 rounded-xl hover:border-purple-200 hover:bg-purple-50/30 transition-all">
                                    <div className="text-sm font-medium text-slate-700 truncate mb-2">{f.name}</div>
                                    <button
                                        onClick={() => sendCommand('audio', f.url)}
                                        className="w-full py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-500 group-hover:bg-purple-600 group-hover:text-white group-hover:border-purple-600 transition-all"
                                    >
                                        播放
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                        <div className="flex justify-between items-center mb-4">
                            <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                <Clock className="text-orange-500" /> 定时广播任务
                            </h2>
                            <button
                                onClick={() => { setEditingSched({ name: '', cron: '0 9 * * *', type: 'tts', content: '', targets: [], enabled: true }); setShowSchedModal(true); }}
                                className="text-sm text-blue-600 font-medium hover:underline"
                            >
                                <Plus size={16} className="inline mr-1" /> 新增任务
                            </button>
                        </div>
                        <div className="space-y-3">
                            {schedules.length === 0 ? (
                                <div className="text-center py-8 text-slate-400 italic bg-slate-50 rounded-xl border border-dashed border-slate-200">
                                    暂无定时任务
                                </div>
                            ) : (
                                schedules.map(s => (
                                    <div key={s.id} className="flex items-center justify-between p-4 bg-slate-50 rounded-xl border border-slate-100 group">
                                        <div className="flex items-center gap-4">
                                            <button
                                                onClick={() => toggleSchedule(s)}
                                                className={`w-10 h-5 rounded-full transition-colors relative ${s.enabled ? 'bg-green-500' : 'bg-slate-300'}`}
                                            >
                                                <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${s.enabled ? 'left-6' : 'left-1'}`}></div>
                                            </button>
                                            <div>
                                                <div className="font-bold text-slate-700">{s.name}</div>
                                                <div className="text-xs text-slate-500">Cron: {s.cron} | 内容: {s.type === 'tts' ? s.content : '音频文件'}</div>
                                            </div>
                                        </div>
                                        <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                                            <button onClick={() => { setEditingSched(s); setShowSchedModal(true); }} className="p-2 text-slate-400 hover:text-blue-600"><Edit2 size={16}/></button>
                                            <button onClick={() => deleteSchedule(s.id)} className="p-2 text-slate-400 hover:text-red-600"><Trash2 size={16}/></button>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            </main>

            {/* Group Modal */}
            {showGroupModal && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
                    <div className="bg-white rounded-3xl p-8 w-[400px] shadow-2xl">
                        <h3 className="text-xl font-bold mb-4">创建设备分组</h3>
                        <p className="text-sm text-slate-500 mb-4">将当前选中的 {selectedTargets.length} 个目标保存为分组。</p>
                        <input
                            type="text"
                            placeholder="分组名称 (如: 一楼办公区)"
                            className="w-full p-3 border border-slate-200 rounded-xl mb-6 outline-none focus:ring-2 focus:ring-blue-500"
                            value={newGroupName}
                            onChange={e => setNewGroupName(e.target.value)}
                        />
                        <div className="flex gap-3">
                            <button onClick={() => setShowGroupModal(false)} className="flex-1 py-3 text-slate-600 font-bold">取消</button>
                            <button onClick={createGroup} className="flex-1 py-3 bg-blue-600 text-white rounded-xl font-bold shadow-lg shadow-blue-200">确认创建</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Schedule Modal */}
            {showSchedModal && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
                    <div className="bg-white rounded-3xl p-8 w-full max-w-lg shadow-2xl overflow-y-auto max-h-[90vh]">
                        <h3 className="text-xl font-bold mb-6">{editingSched.id ? '编辑定时任务' : '新增定时任务'}</h3>
                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-bold text-slate-700 mb-1">任务名称</label>
                                <input type="text" value={editingSched.name} onChange={e => setEditingSched({...editingSched, name: e.target.value})} className="w-full p-3 border rounded-xl outline-none focus:ring-2 focus:ring-blue-500" placeholder="如: 下班铃声" />
                            </div>
                            <div>
                                <label className="block text-sm font-bold text-slate-700 mb-1">Cron 表达式 (分 时 日 月 周)</label>
                                <input type="text" value={editingSched.cron} onChange={e => setEditingSched({...editingSched, cron: e.target.value})} className="w-full p-3 border rounded-xl outline-none focus:ring-2 focus:ring-blue-500" placeholder="0 18 * * 1-5" />
                                <p className="text-[10px] text-slate-400 mt-1">提示: "0 18 * * 1-5" 表示周一至周五 18:00</p>
                            </div>
                            <div>
                                <label className="block text-sm font-bold text-slate-700 mb-1">广播类型</label>
                                <select value={editingSched.type} onChange={e => setEditingSched({...editingSched, type: e.target.value as any})} className="w-full p-3 border rounded-xl outline-none focus:ring-2 focus:ring-blue-500">
                                    <option value="tts">文字转语音 (TTS)</option>
                                    <option value="audio">音频文件</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-sm font-bold text-slate-700 mb-1">广播内容</label>
                                {editingSched.type === 'tts' ? (
                                    <textarea value={editingSched.content} onChange={e => setEditingSched({...editingSched, content: e.target.value})} className="w-full p-3 border rounded-xl outline-none focus:ring-2 focus:ring-blue-500 h-24" placeholder="请输入广播文字..." />
                                ) : (
                                    <select value={editingSched.content} onChange={e => setEditingSched({...editingSched, content: e.target.value})} className="w-full p-3 border rounded-xl outline-none focus:ring-2 focus:ring-blue-500">
                                        <option value="">请选择音频文件</option>
                                        {files.map(f => <option key={f.url} value={f.url}>{f.name}</option>)}
                                    </select>
                                )}
                            </div>
                            <div className="p-4 bg-blue-50 rounded-xl text-blue-700 text-sm">
                                <span className="font-bold">生效目标:</span> {selectedTargets.length === 0 ? '全体设备' : `已选 ${selectedTargets.length} 个目标`}
                            </div>
                        </div>
                        <div className="flex gap-3 mt-8">
                            <button onClick={() => setShowSchedModal(false)} className="flex-1 py-3 text-slate-600 font-bold">取消</button>
                            <button onClick={saveSchedule} className="flex-1 py-3 bg-blue-600 text-white rounded-xl font-bold shadow-lg shadow-blue-200">保存任务</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Controller;

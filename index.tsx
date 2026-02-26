import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Peer } from 'peerjs';

// --- Types ---
type PlayerColor = 'red' | 'blue';
type GameMode = 'sparring' | 'hosinsul';

interface JudgeState {
  id: number;
  active: boolean;    // Sparring: Manual toggle / Hosinsul: Vote state
  vote: number | null; // Electronic vote state (1 or 2)
}

interface ScoreLog {
  id: number;
  time: string;
  round: number;
  message: string;
}

interface ButtonLog {
  id: number;
  time: string;
  message: string;
}

interface PlayerStats {
  name: string;
  region: string;
  score: number;
  gamjeom: number;
  kyonggo: number;
  disqualified: boolean;
}

// --- Constants ---
const POINT_GAP_LIMIT = 5;
const WARNING_DQ_LIMIT = 5;
const VOTE_WINDOW_MS = 750;

const App = () => {
  // --- Game Settings & Info ---
  const [gameMode, setGameMode] = useState<GameMode>('sparring');
  const [tournamentName, setTournamentName] = useState("");
  const [matchNo, setMatchNo] = useState("1");
  const [weightClass, setWeightClass] = useState("일반부");
  
  const [roundDuration, setRoundDuration] = useState(120);
  const [currentRound, setCurrentRound] = useState(1);
  const [timeLeft, setTimeLeft] = useState(1200); 
  const [isRunning, setIsRunning] = useState(false);
  const [isResting, setIsResting] = useState(false);
  const [restTimeLeft, setRestTimeLeft] = useState(300);
  
  const [matchResult, setMatchResult] = useState<string | null>(null);

  // Hosinsul Reveal State
  const [isScoreRevealed, setIsScoreRevealed] = useState(false);

  // --- Player State ---
  const [redPlayer, setRedPlayer] = useState<PlayerStats>({
    name: '', region: '', score: 0, gamjeom: 0, kyonggo: 0, disqualified: false
  });
  const [bluePlayer, setBluePlayer] = useState<PlayerStats>({
    name: '', region: '', score: 0, gamjeom: 0, kyonggo: 0, disqualified: false
  });

  // --- Judges State ---
  const [redJudges, setRedJudges] = useState<JudgeState[]>([
      { id: 1, active: false, vote: null },
      { id: 2, active: false, vote: null },
      { id: 3, active: false, vote: null },
      { id: 4, active: false, vote: null },
      { id: 5, active: false, vote: null },
  ]);
  const [blueJudges, setBlueJudges] = useState<JudgeState[]>([
      { id: 1, active: false, vote: null },
      { id: 2, active: false, vote: null },
      { id: 3, active: false, vote: null },
      { id: 4, active: false, vote: null },
      { id: 5, active: false, vote: null },
  ]);

  // --- Logs State ---
  const [logs, setLogs] = useState<ScoreLog[]>([]);
  const [buttonLogs, setButtonLogs] = useState<ButtonLog[]>([]);

  // --- Modal & View State ---
  const [showHistory, setShowHistory] = useState(false);
  const [historyTab, setHistoryTab] = useState<'score' | 'input'>('score');
  
  // Wireless / PeerJS State
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [myPeerId, setMyPeerId] = useState<string>('');
  const [viewMode, setViewMode] = useState<'host' | 'judge'>('host');
  // Check connections for judges 1-5
  const [judgeConnectionStatus, setJudgeConnectionStatus] = useState<Record<number, boolean>>({ 1: false, 2: false, 3: false, 4: false, 5: false });

  // Button Check Mode State
  const [showButtonCheckModal, setShowButtonCheckModalState] = useState(false);
  const showButtonCheckRef = useRef(false);
  const [buttonCheckState, setButtonCheckState] = useState<Record<string, boolean>>({}); 

  // Judge Mode State (Remote Side)
  const [targetHostId, setTargetHostId] = useState('');
  const [judgeId, setJudgeId] = useState<number | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [remoteGameMode, setRemoteGameMode] = useState<GameMode>('sparring'); // Sync state for judge
  const [hostState, setHostState] = useState<any>(null); // State received from host (for Judge 1)
  
  // Refs for PeerJS
  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<any>(null); // For Judge: connection to host
  const hostConnsRef = useRef<any[]>([]); // For Host: connections from judges
  const peerToJudgeMap = useRef<Map<string, number>>(new Map());

  // Refs for State Access in Callbacks
  const timerRef = useRef<number | null>(null);
  const voteTimeouts = useRef<Record<string, number>>({});
  const timeLeftRef = useRef(timeLeft); // To solve stale closure in logs

  // --- Custom Audio State ---
  const [hasCustomSound, setHasCustomSound] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const customAudioBufferRef = useRef<AudioBuffer | null>(null);

  const setShowButtonCheckModal = (val: boolean) => {
      setShowButtonCheckModalState(val);
      showButtonCheckRef.current = val;
      if (!val) setButtonCheckState({});
  };

  // Sync timeLeftRef with timeLeft state
  useEffect(() => {
    timeLeftRef.current = timeLeft;
  }, [timeLeft]);

  // --- Audio Logic ---
  const getAudioContext = () => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    return audioCtxRef.current;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
          try {
            const arrayBuffer = await file.arrayBuffer();
            const ctx = getAudioContext();
            const decodedBuffer = await ctx.decodeAudioData(arrayBuffer);
            customAudioBufferRef.current = decodedBuffer;
            setHasCustomSound(true);
            
            // Preview
            playBuzzer(); 
            alert("부저음이 변경되었습니다.");
          } catch (err) {
            console.error("Audio decode error:", err);
            alert("오디오 파일을 불러오는데 실패했습니다. (지원되지 않는 형식이거나 손상된 파일)");
          }
      }
  };

  const playBuzzer = () => {
    try {
      const ctx = getAudioContext();
      // Try to resume if suspended (important for some browsers)
      if (ctx.state === 'suspended') {
        ctx.resume();
      }

      if (customAudioBufferRef.current) {
          // Play Custom Sound via Web Audio API
          const source = ctx.createBufferSource();
          source.buffer = customAudioBufferRef.current;
          source.connect(ctx.destination);
          source.start(0);
      } else {
          // Default Buzzer (Oscillator)
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();

          osc.connect(gain);
          gain.connect(ctx.destination);

          // Buzzer Tone (Square wave)
          osc.type = 'square';
          osc.frequency.setValueAtTime(440, ctx.currentTime);
          osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.1); 
          osc.frequency.setValueAtTime(440, ctx.currentTime + 0.1);

          gain.gain.setValueAtTime(0.15, ctx.currentTime);
          gain.gain.linearRampToValueAtTime(0.15, ctx.currentTime + 1.0);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.5);

          osc.start();
          osc.stop(ctx.currentTime + 1.5);
      }
    } catch (e) {
      console.error("Audio play failed", e);
    }
  };

  const prevIsRunningRef = useRef(isRunning);
  const prevTimeLeftRef = useRef(timeLeft);
  const prevMatchResultRef = useRef(matchResult);

  // --- Sound Triggers ---
  useEffect(() => {
    // Only Sparring Mode
    if (gameMode !== 'sparring') {
        prevIsRunningRef.current = isRunning;
        prevTimeLeftRef.current = timeLeft;
        prevMatchResultRef.current = matchResult;
        return;
    }

    // Start Trigger
    if (!prevIsRunningRef.current && isRunning) {
        playBuzzer();
    }

    // End Trigger (Time Over)
    if (prevTimeLeftRef.current > 0 && timeLeft === 0) {
        playBuzzer();
    }

    // End Trigger (Match Result Decision)
    if (!prevMatchResultRef.current && matchResult) {
        playBuzzer();
    }

    prevIsRunningRef.current = isRunning;
    prevTimeLeftRef.current = timeLeft;
    prevMatchResultRef.current = matchResult;
  }, [isRunning, timeLeft, matchResult, gameMode]);


  // --- Sync Game Mode & State to Judges ---
  const lastBroadcastTime = useRef(0);

  const broadcastState = () => {
      const state = {
          red: redPlayer,
          blue: bluePlayer,
          timeLeft,
          isRunning,
          isResting,
          currentRound,
          matchResult,
          gameMode
      };
      hostConnsRef.current.forEach(conn => {
          if (conn.open) {
              conn.send({ type: 'state_update', state });
          }
      });
  };

  useEffect(() => {
    // Whenever gameMode changes, broadcast to all judges
    hostConnsRef.current.forEach(conn => {
        if (conn.open) {
            conn.send({ type: 'gamemode', mode: gameMode });
        }
    });
  }, [gameMode]);

  // Broadcast state on changes
  useEffect(() => {
      const now = Date.now();
      // Throttle time updates if running, but send immediately on other changes
      if (isRunning && now - lastBroadcastTime.current < 900) {
          // If only time changed, skip. But checking "only time changed" is hard here.
          // We rely on the fact that other state changes are less frequent.
          // If isRunning changed, we definitely want to send.
          if (prevIsRunningRef.current === isRunning) return; 
      }
      lastBroadcastTime.current = now;
      broadcastState();
  }, [redPlayer, bluePlayer, isRunning, isResting, currentRound, matchResult, timeLeft, gameMode]);

  // Command Handler Ref (to access fresh state in PeerJS callbacks)
  const handleRemoteCommand = (data: any) => {
      if (data.cmd === 'toggle_timer') {
          handleStartPause();
      }
      if (data.cmd === 'penalty') {
          if (data.penaltyType === 'kyonggo') handleKyonggo(data.color, data.delta);
          if (data.penaltyType === 'gamjeom') handleGamjeom(data.color, data.delta);
      }
  };
  const commandHandlerRef = useRef(handleRemoteCommand);
  useEffect(() => { commandHandlerRef.current = handleRemoteCommand; });

  // --- PeerJS Initialization ---
  useEffect(() => {
    const peer = new Peer();
    
    peer.on('open', (id) => {
        console.log('My Peer ID is: ' + id);
        setMyPeerId(id);
    });

    peer.on('connection', (conn) => {
        conn.on('open', () => {
            console.log('Connected to: ' + conn.peer);
            hostConnsRef.current.push(conn);
            // Send current game mode immediately on connection
            conn.send({ type: 'gamemode', mode: gameMode });
        });

        conn.on('data', (data: any) => {
            if (data.type === 'register') {
                const jId = data.judgeId;
                peerToJudgeMap.current.set(conn.peer, jId);
                setJudgeConnectionStatus(prev => ({...prev, [jId]: true}));
            }
            
            if (data.type === 'vote') {
                if (showButtonCheckRef.current) {
                    const key = `${data.judgeId}-${data.color}-${data.points}`;
                    setButtonCheckState(prev => ({...prev, [key]: true}));
                    setTimeout(() => {
                        setButtonCheckState(prev => ({...prev, [key]: false}));
                    }, 300);
                    return;
                }
                handleElectronicVote(data.color, data.judgeId, data.points);
            }

            if (data.type === 'command') {
                commandHandlerRef.current(data);
            }
        });
        
        conn.on('close', () => {
            hostConnsRef.current = hostConnsRef.current.filter(c => c !== conn);
            const jId = peerToJudgeMap.current.get(conn.peer);
            if (jId) {
                setJudgeConnectionStatus(prev => ({...prev, [jId]: false}));
                peerToJudgeMap.current.delete(conn.peer);
            }
        });

        conn.on('error', (err) => {
            console.error('Connection error:', err);
        });
    });

    peerRef.current = peer;
    return () => { peer.destroy(); };
  }, [gameMode]); 

  // --- Connect Logic (Judge) ---
  const connectToHost = () => {
      if (!peerRef.current || !targetHostId || !judgeId) return;
      const conn = peerRef.current.connect(targetHostId);
      conn.on('open', () => {
          setIsConnected(true);
          connRef.current = conn;
          conn.send({ type: 'register', judgeId: judgeId });
      });
      conn.on('data', (data: any) => {
          if (data.type === 'gamemode') {
              setRemoteGameMode(data.mode);
          }
          if (data.type === 'state_update') {
              setHostState(data.state);
          }
      });
      conn.on('close', () => {
          setIsConnected(false);
          alert('호스트와 연결이 끊어졌습니다.');
          connRef.current = null;
      });
      conn.on('error', (err) => {
          alert('연결 실패. ID를 확인하세요.');
      });
  };

  const sendVote = (color: PlayerColor, points: number) => {
      if (!connRef.current || !judgeId) return;
      if (navigator.vibrate) navigator.vibrate(50);
      connRef.current.send({ type: 'vote', color, judgeId, points });
  };


  // --- Game Timer ---
  useEffect(() => {
    // Timer is only active in sparring mode
    if (gameMode === 'sparring' && isRunning && timeLeft > 0 && !matchResult) {
      timerRef.current = window.setInterval(() => {
        setTimeLeft((prev) => {
          if (prev <= 1) { setIsRunning(false); return 0; }
          return prev - 1;
        });
      }, 100);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [isRunning, timeLeft, matchResult, gameMode]);

  // --- Rest Timer ---
  useEffect(() => {
    let interval: number | null = null;
    if (gameMode === 'sparring' && isResting && restTimeLeft > 0) {
      interval = window.setInterval(() => {
        setRestTimeLeft((prev) => {
            if (prev <= 1) return 0;
            return prev - 1;
        });
      }, 100);
    }
    return () => { if (interval) clearInterval(interval); };
  }, [isResting, restTimeLeft, gameMode]);

  // --- Rules Enforcement (Sparring Only) ---
  useEffect(() => {
    if (gameMode === 'hosinsul') return; // No auto-end in Hosinsul
    if (matchResult) return;
    const diff = Math.abs(redPlayer.score - bluePlayer.score);
    if (diff >= POINT_GAP_LIMIT) {
      setIsRunning(false);
      setMatchResult(redPlayer.score > bluePlayer.score ? "홍 승 (점수차)" : "청 승 (점수차)");
    }
    if (redPlayer.kyonggo >= WARNING_DQ_LIMIT) {
        setRedPlayer(p => ({...p, disqualified: true}));
        setIsRunning(false);
        setMatchResult("청 승 (홍 실격)");
    }
    if (bluePlayer.kyonggo >= WARNING_DQ_LIMIT) {
        setBluePlayer(p => ({...p, disqualified: true}));
        setIsRunning(false);
        setMatchResult("홍 승 (청 실격)");
    }
  }, [redPlayer, bluePlayer, matchResult, gameMode]);

  // --- Hosinsul Score Calculation ---
  useEffect(() => {
      if (gameMode === 'hosinsul') {
          // Score is simply the count of active judges for each side
          const rScore = redJudges.filter(j => j.active).length;
          const bScore = blueJudges.filter(j => j.active).length;
          setRedPlayer(prev => ({ ...prev, score: rScore }));
          setBluePlayer(prev => ({ ...prev, score: bScore }));
      }
  }, [redJudges, blueJudges, gameMode]);

  // --- Consensus Logic (Sparring Only) ---
  useEffect(() => {
      if (gameMode === 'hosinsul' || matchResult) return;
      
      const red1 = redJudges.filter(j => j.vote === 1);
      if (red1.length >= 2) { updateScore('red', 1, true, red1.map(j => j.id)); return; }
      const red2 = redJudges.filter(j => j.vote === 2);
      if (red2.length >= 2) { updateScore('red', 2, true, red2.map(j => j.id)); return; }

      const blue1 = blueJudges.filter(j => j.vote === 1);
      if (blue1.length >= 2) { updateScore('blue', 1, true, blue1.map(j => j.id)); return; }
      const blue2 = blueJudges.filter(j => j.vote === 2);
      if (blue2.length >= 2) { updateScore('blue', 2, true, blue2.map(j => j.id)); return; }

  }, [redJudges, blueJudges, matchResult, gameMode]);

  // --- Helper Functions ---
  const formatTime = (deciseconds: number) => {
    if (deciseconds <= 100) return (deciseconds / 10).toFixed(1);
    const seconds = Math.ceil(deciseconds / 10);
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const addLog = (msg: string) => {
    // Use Ref to avoid stale closure issue in callbacks
    const currentTime = timeLeftRef.current;
    setLogs(prev => [{
      id: Date.now() + Math.random(),
      time: gameMode === 'sparring' ? formatTime(currentTime) : '0:00',
      round: currentRound,
      message: msg
    }, ...prev]);
  };

  const addButtonLog = (color: PlayerColor, judgeId: number, points: number) => {
    // Use Ref to avoid stale closure issue in callbacks
    const currentTime = timeLeftRef.current;
    const teamName = color === 'red' ? '홍' : '청';
    setButtonLogs(prev => [{
      id: Date.now() + Math.random(),
      time: gameMode === 'sparring' ? formatTime(currentTime) : '0:00',
      message: `${teamName} 부심${judgeId} : +${points} 입력`
    }, ...prev]);
  };

  // --- Update Score ---
  const updateScore = (color: PlayerColor, points: number, isElectronic = false, electronicJudges: number[] = []) => {
    if (matchResult) return;
    // Only used in Sparring
    const teamName = color === 'red' ? '홍' : '청';

    if (!isElectronic) {
        const activeJudges = color === 'red' ? redJudges : blueJudges;
        const participating = activeJudges.filter(j => j.active && j.id <= 3); // Manual sparring only checks 3 judges usually
        if (participating.length < 2) return;

        const setPlayer = color === 'red' ? setRedPlayer : setBluePlayer;
        const resetJudges = color === 'red' 
          ? () => setRedJudges(prev => prev.map(j => ({ ...j, active: false })))
          : () => setBlueJudges(prev => prev.map(j => ({ ...j, active: false })));

        setPlayer(prev => ({ ...prev, score: prev.score + points }));
        resetJudges();
        addLog(`${teamName} 득점 +${points} (부심[${participating.map(j=>j.id).join(',')}] - 수동)`);
    } else {
        const setPlayer = color === 'red' ? setRedPlayer : setBluePlayer;
        const resetVotes = color === 'red'
          ? () => setRedJudges(prev => prev.map(j => ({ ...j, vote: null })))
          : () => setBlueJudges(prev => prev.map(j => ({ ...j, vote: null })));

        setPlayer(prev => ({ ...prev, score: prev.score + points }));
        resetVotes();
        [1,2,3].forEach(id => {
            const key = `${color}-${id}`;
            if (voteTimeouts.current[key]) clearTimeout(voteTimeouts.current[key]);
        });
        addLog(`${teamName} 득점 +${points} (부심[${electronicJudges.join(',')}] - 전자)`);
    }
  };

  const adjustScore = (color: PlayerColor, points: number) => {
    if (matchResult) return;
    const setPlayer = color === 'red' ? setRedPlayer : setBluePlayer;
    setPlayer(prev => ({ ...prev, score: Math.max(0, prev.score + points) }));
    addLog(`${color === 'red' ? '홍' : '청'} 점수 정정 ${points > 0 ? '+' : ''}${points}`);
  };

  const handleElectronicVote = (color: PlayerColor, judgeId: number, points: number) => {
      if (matchResult) return;
      
      // HOSINSUL LOGIC
      if (gameMode === 'hosinsul') {
          // Independent Toggle (No mutual exclusivity, so sum != 5 enforced)
          if (color === 'red') {
              setRedJudges(prev => prev.map(j => j.id === judgeId ? { ...j, active: !j.active } : j));
              // Blue is NOT touched
          } else {
              setBlueJudges(prev => prev.map(j => j.id === judgeId ? { ...j, active: !j.active } : j));
              // Red is NOT touched
          }
          addButtonLog(color, judgeId, 1);
          return;
      }

      // SPARRING LOGIC (Only judges 1-3 valid)
      if (judgeId > 3) return;

      addButtonLog(color, judgeId, points);
      const key = `${color}-${judgeId}`;
      if (voteTimeouts.current[key]) clearTimeout(voteTimeouts.current[key]);

      const setJudges = color === 'red' ? setRedJudges : setBlueJudges;
      setJudges(prev => prev.map(j => j.id === judgeId ? { ...j, vote: points } : j));

      voteTimeouts.current[key] = window.setTimeout(() => {
          setJudges(prev => prev.map(j => j.id === judgeId ? { ...j, vote: null } : j));
      }, VOTE_WINDOW_MS);
  };

  // --- Keyboard Handling ---
  useEffect(() => {
      if (viewMode === 'judge') return;
      const handleKeyDown = (e: KeyboardEvent) => {
          const key = e.key.toUpperCase();
          if (key === 'Q') handleElectronicVote('red', 1, 1);
          if (key === 'W') handleElectronicVote('red', 2, 1);
          if (key === 'E') handleElectronicVote('red', 3, 1);
          if (key === 'A') handleElectronicVote('red', 1, 2);
          if (key === 'S') handleElectronicVote('red', 2, 2);
          if (key === 'D') handleElectronicVote('red', 3, 2);

          if (key === 'U') handleElectronicVote('blue', 1, 1);
          if (key === 'I') handleElectronicVote('blue', 2, 1);
          if (key === 'O') handleElectronicVote('blue', 3, 1);
          if (key === 'J') handleElectronicVote('blue', 1, 2);
          if (key === 'K') handleElectronicVote('blue', 2, 2);
          if (key === 'L') handleElectronicVote('blue', 3, 2);
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
  }, [matchResult, viewMode, gameMode]);

  // --- Penalty Handling (Sparring Only) ---
  const handleKyonggo = (color: PlayerColor, delta: number) => {
    if (matchResult || gameMode === 'hosinsul') return;
    const isRed = color === 'red';
    const player = isRed ? redPlayer : bluePlayer;
    const setPlayer = isRed ? setRedPlayer : setBluePlayer;
    if (delta > 0) {
        const newCount = player.kyonggo + 1;
        setPlayer(prev => ({...prev, kyonggo: newCount}));
        addLog(`${isRed?'홍':'청'} 경고 (${newCount}회)`);
        if (newCount % 2 === 0) handleGamjeom(color, 1, true);
    } else {
        if (player.kyonggo <= 0) return;
        const currentCount = player.kyonggo;
        if (currentCount % 2 === 0) handleGamjeom(color, -1, true);
        setPlayer(prev => ({...prev, kyonggo: currentCount - 1}));
        addLog(`${isRed?'홍':'청'} 경고 취소`);
    }
  };

  const handleGamjeom = (color: PlayerColor, delta: number, automated = false) => {
    if (matchResult || gameMode === 'hosinsul') return;
    const isRed = color === 'red';
    const player = isRed ? redPlayer : bluePlayer;
    const setPlayer = isRed ? setRedPlayer : setBluePlayer;
    const setOpponent = isRed ? setBluePlayer : setRedPlayer;

    if (delta > 0) {
        setOpponent(prev => ({...prev, score: prev.score + 1}));
        if (!automated) {
            setPlayer(prev => ({...prev, gamjeom: prev.gamjeom + 1, kyonggo: prev.kyonggo + 2 }));
            addLog(`${isRed?'홍':'청'} 감점 (+1 상대 점수, 경고 +2)`);
        } else {
            setPlayer(prev => ({...prev, gamjeom: prev.gamjeom + 1}));
            addLog(`${isRed?'홍':'청'} 감점 (+1 상대 점수) [경고누적]`);
        }
    } else {
        if (player.gamjeom <= 0) return;
        setOpponent(prev => ({...prev, score: Math.max(0, prev.score - 1)}));
        if (!automated) {
            setPlayer(prev => ({...prev, gamjeom: prev.gamjeom - 1, kyonggo: Math.max(0, prev.kyonggo - 2) }));
            addLog(`${isRed?'홍':'청'} 감점 취소 (-1 상대 점수, 경고 -2)`);
        } else {
            setPlayer(prev => ({...prev, gamjeom: prev.gamjeom - 1}));
            addLog(`${isRed?'홍':'청'} 감점 취소 (-1 상대 점수) [경고취소]`);
        }
    }
  };

  // --- Controls ---
  const resetMatch = () => {
      // Ensure audio context is ready on user interaction
      const ctx = getAudioContext();
      if (ctx.state === 'suspended') ctx.resume();

      setIsRunning(false); setIsResting(false);
      setTimeLeft(roundDuration * 10); setRestTimeLeft(300);
      setCurrentRound(1); setMatchResult(null);
      setIsScoreRevealed(false);
      
      const resetStats = { score: 0, gamjeom: 0, kyonggo: 0, disqualified: false };
      setRedPlayer(p => ({...p, ...resetStats})); setBluePlayer(p => ({...p, ...resetStats}));
      setRedJudges(p => p.map(j => ({...j, active: false, vote: null})));
      setBlueJudges(p => p.map(j => ({...j, active: false, vote: null})));
      setLogs([]); setButtonLogs([]);
  };

  const handleStartPause = () => { 
      // Ensure audio context is ready on user interaction
      const ctx = getAudioContext();
      if (ctx.state === 'suspended') ctx.resume();

      if (isResting) setIsResting(false); 
      setIsRunning(!isRunning); 
  };
  const handleRest = () => { setIsRunning(false); setIsResting(true); setRestTimeLeft(300); };
  
  const toggleJudge = (color: PlayerColor, id: number) => {
    if (gameMode === 'hosinsul') {
        // Exclusivity Logic for Hosinsul
        if (color === 'red') {
             setRedJudges(p => p.map(j => j.id === id ? { ...j, active: !j.active } : j));
             setBlueJudges(p => p.map(j => j.id === id ? { ...j, active: false } : j)); // Unset blue
        } else {
             setBlueJudges(p => p.map(j => j.id === id ? { ...j, active: !j.active } : j));
             setRedJudges(p => p.map(j => j.id === id ? { ...j, active: false } : j)); // Unset red
        }
    } else {
        // Standard Sparring toggle (manual consensus)
        const setJudges = color === 'red' ? setRedJudges : setBlueJudges;
        setJudges(p => p.map(j => j.id === id ? { ...j, active: !j.active } : j));
    }
  };

  const setSpecificGameMode = (mode: GameMode) => {
      if (gameMode === mode) return;
      resetMatch();
      setGameMode(mode);
      setIsScoreRevealed(false);
  };

  const toggleGameMode = () => {
      setSpecificGameMode(gameMode === 'sparring' ? 'hosinsul' : 'sparring');
  };
  
  const getDisplayResult = () => {
    if (matchResult) return matchResult;
    
    // Hosinsul Logic
    if (gameMode === 'hosinsul' && isScoreRevealed) {
        if (redPlayer.score > bluePlayer.score) return "홍 승";
        if (bluePlayer.score > redPlayer.score) return "청 승";
        return "무승부";
    }
    
    // Sparring Logic - Time Over
    if (gameMode === 'sparring' && timeLeft === 0) {
        // REQUEST: Round 1 AND 1 Minute (60s) duration -> No result message
        if (currentRound === 1 && roundDuration === 60) {
            return null;
        }

        if (redPlayer.score > bluePlayer.score) return "홍 승";
        if (bluePlayer.score > redPlayer.score) return "청 승";
        return "경기 종료";
    }

    return null;
  };

  const finalResultText = getDisplayResult();

  // --- Render Functions ---
  const renderCircles = (count: number, color: string) => (
    <div style={{
        width: '40px', height: '40px', borderRadius: '50%', background: color,
        border: '3px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: '1.5rem', fontWeight: 'bold', color: color === '#FFD700' ? 'black' : 'white',
        boxShadow: '0 2px 5px rgba(0,0,0,0.5)'
    }}>{count}</div>
  );

  const getJudgeBtnStyle = (judge: JudgeState, color: PlayerColor) => {
      const baseColor = color === 'red' ? '#200' : '#001';
      const activeColor = color === 'red' ? '#ff0000' : '#0047BB';
      const voteColor = '#FFD700';
      
      let background = baseColor;
      let border = `1px solid ${color === 'red' ? '#500' : '#005'}`;
      let text = `부심${judge.id}`;
      let textColor = '#fff';

      // Hosinsul mode: Active means "Voted for this color"
      // Sparring mode: Active means "Manual Selection"
      if (judge.vote !== null) {
          // Momentary electronic vote visual
          background = voteColor; textColor = '#000'; text = `+${judge.vote}`; border = '2px solid #fff';
      } else if (judge.active) {
          background = activeColor; border = '2px solid #fff';
      }
      return { style: { ...styles.judgeBtn, background, border, color: textColor }, text };
  };
  
  // Helper to check voting status for Hosinsul
  const getJudgeVotingStatus = (id: number) => {
      const voted = redJudges.find(j => j.id === id)?.active || blueJudges.find(j => j.id === id)?.active;
      return voted;
  };

  const sendRemoteCommand = (cmd: string, payload: any = {}) => {
      if (!connRef.current) return;
      if (navigator.vibrate) navigator.vibrate(50);
      connRef.current.send({ type: 'command', cmd, ...payload });
  };

  // --- VIEW: Judge Remote ---
  if (viewMode === 'judge') {
      return (
          <div style={{...styles.appContainer, padding:'20px', alignItems:'center'}}>
              <h2 style={{color:'white'}}>부심 리모컨 (Wireless Judge)</h2>
              
              {!isConnected ? (
                  <div style={{display:'flex', flexDirection:'column', gap:'15px', width:'100%', maxWidth:'400px'}}>
                      <input 
                        placeholder="호스트 ID 입력 (Host ID)"
                        value={targetHostId}
                        onChange={e => setTargetHostId(e.target.value)}
                        style={styles.modalInput}
                      />
                      <div style={{display:'flex', gap:'10px', flexWrap:'wrap', justifyContent:'center'}}>
                          {[1, 2, 3, 4, 5].map(id => (
                              <button 
                                key={id}
                                onClick={() => setJudgeId(id)}
                                style={{
                                    ...styles.subActionBtn, 
                                    background: judgeId === id ? '#FFD700' : '#333',
                                    color: judgeId === id ? '#000' : '#fff',
                                    flex: '0 0 18%'
                                }}
                              >
                                  부심 {id}
                              </button>
                          ))}
                      </div>
                      <button 
                        onClick={connectToHost}
                        disabled={!targetHostId || !judgeId}
                        style={{...styles.mainActionBtn, opacity: (!targetHostId || !judgeId) ? 0.5 : 1}}
                      >
                          연결하기
                      </button>
                      <button onClick={() => setViewMode('host')} style={styles.subActionBtn}>
                          메인 화면으로 돌아가기
                      </button>
                  </div>
              ) : (
                  judgeId === 1 ? (
                    // --- CHIEF REFEREE INTERFACE (Judge 1) ---
                    <div style={{display:'flex', flexDirection:'column', width:'100%', height:'100%', gap:'10px'}}>
                        {/* Header with Timer */}
                        <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', background:'#222', padding:'10px', borderRadius:'8px'}}>
                            <div style={{color:'#FFD700', fontWeight:'bold'}}>주심 (Chief Referee)</div>
                            <div style={{fontSize:'2rem', fontWeight:'bold', color: hostState?.isRunning ? '#0f0' : '#fff', fontFamily:'monospace'}}>
                                {hostState ? formatTime(hostState.timeLeft) : '0:00'}
                            </div>
                            <button 
                                onClick={() => sendRemoteCommand('toggle_timer')}
                                style={{padding:'10px 20px', background: hostState?.isRunning ? '#555' : '#0a0', color:'white', border:'none', borderRadius:'5px', fontSize:'1.2rem', fontWeight:'bold'}}
                            >
                                {hostState?.isRunning ? '일시정지' : '시작'}
                            </button>
                        </div>

                        {/* Scores & Penalties */}
                        <div style={{flex:1, display:'flex', gap:'10px'}}>
                            {/* RED */}
                            <div style={{flex:1, background:'#200', borderRadius:'8px', padding:'10px', display:'flex', flexDirection:'column', alignItems:'center'}}>
                                <div style={{fontSize:'1.5rem', color:'#f88'}}>RED</div>
                                <div style={{fontSize:'4rem', fontWeight:'bold', color:'white', fontFamily:'Oswald'}}>{hostState?.red.score || 0}</div>
                                
                                {/* Penalties */}
                                <div style={{display:'flex', flexDirection:'column', gap:'10px', width:'100%', marginTop:'10px'}}>
                                    <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', background:'#400', padding:'5px', borderRadius:'5px'}}>
                                        <span style={{fontSize:'0.9rem'}}>경고 ({hostState?.red.kyonggo || 0})</span>
                                        <div style={{display:'flex', gap:'5px'}}>
                                            <button onClick={() => sendRemoteCommand('penalty', {color:'red', penaltyType:'kyonggo', delta:-1})} style={{...styles.miniBtn, width:'40px', height:'40px', fontSize:'1.2rem'}}>-</button>
                                            <button onClick={() => sendRemoteCommand('penalty', {color:'red', penaltyType:'kyonggo', delta:1})} style={{...styles.miniBtn, width:'40px', height:'40px', fontSize:'1.2rem'}}>+</button>
                                        </div>
                                    </div>
                                    <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', background:'#400', padding:'5px', borderRadius:'5px'}}>
                                        <span style={{fontSize:'0.9rem'}}>감점 ({hostState?.red.gamjeom || 0})</span>
                                        <div style={{display:'flex', gap:'5px'}}>
                                            <button onClick={() => sendRemoteCommand('penalty', {color:'red', penaltyType:'gamjeom', delta:-1})} style={{...styles.miniBtn, width:'40px', height:'40px', fontSize:'1.2rem'}}>-</button>
                                            <button onClick={() => sendRemoteCommand('penalty', {color:'red', penaltyType:'gamjeom', delta:1})} style={{...styles.miniBtn, width:'40px', height:'40px', fontSize:'1.2rem'}}>+</button>
                                        </div>
                                    </div>
                                </div>
                                
                                {/* Voting Buttons */}
                                <div style={{marginTop:'auto', width:'100%', display:'flex', gap:'5px'}}>
                                     <button onPointerDown={(e) => { e.preventDefault(); sendVote('red', 1); }} style={{...styles.remoteBtn, background:'#900', fontSize:'1.5rem', border:'1px solid #f55'}}>+1</button>
                                     <button onPointerDown={(e) => { e.preventDefault(); sendVote('red', 2); }} style={{...styles.remoteBtn, background:'#500', fontSize:'1.5rem', border:'1px solid #f55'}}>+2</button>
                                </div>
                            </div>

                            {/* BLUE */}
                            <div style={{flex:1, background:'#001', borderRadius:'8px', padding:'10px', display:'flex', flexDirection:'column', alignItems:'center'}}>
                                <div style={{fontSize:'1.5rem', color:'#88f'}}>BLUE</div>
                                <div style={{fontSize:'4rem', fontWeight:'bold', color:'white', fontFamily:'Oswald'}}>{hostState?.blue.score || 0}</div>
                                
                                {/* Penalties */}
                                <div style={{display:'flex', flexDirection:'column', gap:'10px', width:'100%', marginTop:'10px'}}>
                                    <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', background:'#003', padding:'5px', borderRadius:'5px'}}>
                                        <span style={{fontSize:'0.9rem'}}>경고 ({hostState?.blue.kyonggo || 0})</span>
                                        <div style={{display:'flex', gap:'5px'}}>
                                            <button onClick={() => sendRemoteCommand('penalty', {color:'blue', penaltyType:'kyonggo', delta:-1})} style={{...styles.miniBtn, width:'40px', height:'40px', fontSize:'1.2rem'}}>-</button>
                                            <button onClick={() => sendRemoteCommand('penalty', {color:'blue', penaltyType:'kyonggo', delta:1})} style={{...styles.miniBtn, width:'40px', height:'40px', fontSize:'1.2rem'}}>+</button>
                                        </div>
                                    </div>
                                    <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', background:'#003', padding:'5px', borderRadius:'5px'}}>
                                        <span style={{fontSize:'0.9rem'}}>감점 ({hostState?.blue.gamjeom || 0})</span>
                                        <div style={{display:'flex', gap:'5px'}}>
                                            <button onClick={() => sendRemoteCommand('penalty', {color:'blue', penaltyType:'gamjeom', delta:-1})} style={{...styles.miniBtn, width:'40px', height:'40px', fontSize:'1.2rem'}}>-</button>
                                            <button onClick={() => sendRemoteCommand('penalty', {color:'blue', penaltyType:'gamjeom', delta:1})} style={{...styles.miniBtn, width:'40px', height:'40px', fontSize:'1.2rem'}}>+</button>
                                        </div>
                                    </div>
                                </div>

                                {/* Voting Buttons */}
                                <div style={{marginTop:'auto', width:'100%', display:'flex', gap:'5px'}}>
                                     <button onPointerDown={(e) => { e.preventDefault(); sendVote('blue', 1); }} style={{...styles.remoteBtn, background:'#003366', fontSize:'1.5rem', border:'1px solid #55f'}}>+1</button>
                                     <button onPointerDown={(e) => { e.preventDefault(); sendVote('blue', 2); }} style={{...styles.remoteBtn, background:'#001133', fontSize:'1.5rem', border:'1px solid #55f'}}>+2</button>
                                </div>
                            </div>
                        </div>
                        <button onClick={() => { connRef.current?.close(); setIsConnected(false); }} style={styles.subActionBtn}>
                           연결 종료
                        </button>
                    </div>
                  ) : (
                    // --- STANDARD JUDGE INTERFACE ---
                    <div style={{display:'flex', flexDirection:'column', width:'100%', height:'100%', gap:'10px'}}>
                       <div style={{textAlign:'center', color:'#FFD700', marginBottom:'10px'}}>
                           연결됨: 부심 {judgeId} ({remoteGameMode === 'hosinsul' ? '호신술' : '대련'})
                       </div>
                       
                       <div style={{flex:1, display:'flex', gap:'10px'}}>
                           {/* RED Controls */}
                           <div style={{flex:1, display:'flex', flexDirection:'column', gap:'10px'}}>
                               <button 
                                 onPointerDown={(e) => { e.preventDefault(); sendVote('red', 1); }}
                                 style={{...styles.remoteBtn, background:'#900', border:'2px solid #f00'}}
                               >
                                   홍 (RED)
                                   {remoteGameMode === 'sparring' && <span style={{fontSize:'1rem', display:'block'}}>+1점</span>}
                               </button>
                               {remoteGameMode === 'sparring' && (
                                   <button 
                                     onPointerDown={(e) => { e.preventDefault(); sendVote('red', 2); }}
                                     style={{...styles.remoteBtn, background:'#500', border:'2px solid #f00'}}
                                   >
                                       홍 (RED)
                                       <span style={{fontSize:'1rem', display:'block'}}>+2점</span>
                                   </button>
                               )}
                           </div>
                           
                           {/* BLUE Controls */}
                           <div style={{flex:1, display:'flex', flexDirection:'column', gap:'10px'}}>
                                <button 
                                 onPointerDown={(e) => { e.preventDefault(); sendVote('blue', 1); }}
                                 style={{...styles.remoteBtn, background:'#003366', border:'2px solid #00f'}}
                               >
                                   청 (BLUE)
                                   {remoteGameMode === 'sparring' && <span style={{fontSize:'1rem', display:'block'}}>+1점</span>}
                               </button>
                               {remoteGameMode === 'sparring' && (
                                   <button 
                                     onPointerDown={(e) => { e.preventDefault(); sendVote('blue', 2); }}
                                     style={{...styles.remoteBtn, background:'#001133', border:'2px solid #00f'}}
                                   >
                                       청 (BLUE)
                                       <span style={{fontSize:'1rem', display:'block'}}>+2점</span>
                                   </button>
                               )}
                           </div>
                       </div>
                       <button onClick={() => { connRef.current?.close(); setIsConnected(false); }} style={styles.subActionBtn}>
                           연결 종료
                       </button>
                   </div>
                  )
              )}
          </div>
      );
  }

  // --- VIEW: Host (Scoreboard) ---
  return (
    <div style={styles.appContainer}>
      <style>{`
        @keyframes pulse { 0% { transform: scale(1); } 50% { transform: scale(1.05); } 100% { transform: scale(1); } }
        @keyframes blink { 0% { opacity: 1; } 50% { opacity: 0.3; } 100% { opacity: 1; } }
      `}</style>
      
      {/* Wireless Connect Modal */}
      {showConnectModal && (
          <div style={styles.modalOverlay}>
              <div style={styles.modalContent}>
                  <div style={styles.modalHeader}>
                    <h3>무선 연결 (Wireless Connect)</h3>
                    <button onClick={() => setShowConnectModal(false)} style={styles.closeBtn}>X</button>
                  </div>
                  
                  {/* NEW SECTION: Game Mode Selection */}
                  <div style={{marginBottom:'15px', paddingBottom:'15px', borderBottom:'1px solid #444'}}>
                      <div style={{fontSize:'0.9rem', color:'#aaa', marginBottom:'8px', textAlign:'center'}}>경기 모드 선택 (Select Mode)</div>
                      <div style={{display:'flex', gap:'10px'}}>
                          <button 
                            onClick={() => setSpecificGameMode('sparring')}
                            style={{
                                ...styles.subActionBtn,
                                background: gameMode === 'sparring' ? '#FFD700' : '#333',
                                color: gameMode === 'sparring' ? '#000' : '#888',
                                border: gameMode === 'sparring' ? '1px solid #FFD700' : '1px solid #444',
                                fontWeight: 'bold', padding:'12px', fontSize: '1rem'
                            }}
                          >
                              🥊 대련경기
                          </button>
                          <button 
                            onClick={() => setSpecificGameMode('hosinsul')}
                            style={{
                                ...styles.subActionBtn,
                                background: gameMode === 'hosinsul' ? '#FFD700' : '#333',
                                color: gameMode === 'hosinsul' ? '#000' : '#888',
                                border: gameMode === 'hosinsul' ? '1px solid #FFD700' : '1px solid #444',
                                fontWeight: 'bold', padding:'12px', fontSize: '1rem'
                            }}
                          >
                              🛡️ 호신술 경기
                          </button>
                      </div>
                  </div>

                  <p style={{color:'#aaa'}}>부심 기기에서 아래 모드로 접속 후, 이 ID를 입력하세요.</p>
                  
                  <div style={{background:'#000', padding:'15px', fontSize:'1.5rem', fontWeight:'bold', textAlign:'center', color:'#FFD700', userSelect:'all', border:'1px solid #444'}}>
                      {myPeerId || "ID 생성 중..."}
                  </div>

                  {/* Connection Status in Modal */}
                  <div style={{marginTop:'15px', padding:'10px', background:'#333', borderRadius:'5px'}}>
                      <div style={{fontSize:'0.9rem', color:'#ccc', marginBottom:'5px', textAlign:'center'}}>현재 연결 상태</div>
                      <div style={{display:'flex', justifyContent:'center', gap:'15px', flexWrap:'wrap'}}>
                        {[1, 2, 3, 4, 5].map(id => (
                            <div key={id} style={{display:'flex', alignItems:'center', gap:'5px', color: judgeConnectionStatus[id] ? '#0f0' : '#888'}}>
                                <div style={{width:'10px', height:'10px', borderRadius:'50%', background: judgeConnectionStatus[id] ? '#0f0' : '#888'}}></div>
                                부심 {id}
                            </div>
                        ))}
                      </div>
                  </div>
                  
                  <div style={{marginTop:'20px', textAlign:'center'}}>
                      <p style={{marginBottom:'10px'}}>혹은 이 기기를 부심 리모컨으로 사용하시겠습니까?</p>
                      <button onClick={() => { setViewMode('judge'); setShowConnectModal(false); }} style={styles.mainActionBtn}>
                          부심 리모컨 모드로 전환
                      </button>
                  </div>
              </div>
          </div>
      )}

      {/* Button Check Modal */}
      {showButtonCheckModal && (
          <div style={styles.modalOverlay}>
              <div style={styles.modalContent}>
                   <div style={styles.modalHeader}>
                    <h3>버튼 점검 모드 (Button Check)</h3>
                    <button onClick={() => setShowButtonCheckModal(false)} style={styles.closeBtn}>완료</button>
                  </div>
                  <p style={{color:'#f99', textAlign:'center', marginBottom:'20px'}}>
                      ※ 이 모드에서는 점수가 기록되지 않습니다.<br/>
                      부심들이 버튼을 누르면 아래 표에 불이 들어옵니다.
                  </p>
                  
                  <div style={{display:'flex', flexDirection:'column', gap:'10px', maxHeight:'400px', overflowY:'auto'}}>
                      {[1, 2, 3, 4, 5].map(id => (
                          <div key={id} style={{display:'flex', alignItems:'center', background:'#333', padding:'10px', borderRadius:'5px'}}>
                              <div style={{width:'80px', fontWeight:'bold', color: judgeConnectionStatus[id] ? '#fff' : '#888'}}>
                                  부심 {id} {judgeConnectionStatus[id] ? '(연결)' : '(대기)'}
                              </div>
                              <div style={{flex:1, display:'grid', gridTemplateColumns:'repeat(2, 1fr)', gap:'5px'}}>
                                  {/* Red */}
                                  <div style={{
                                      background: (buttonCheckState[`${id}-red-1`] || buttonCheckState[`${id}-red-2`]) ? '#f00' : '#200',
                                      color: '#fff', textAlign:'center', padding:'10px', borderRadius:'4px',
                                      border: '1px solid #500', transition: 'background 0.1s'
                                  }}>홍 (RED)</div>
                                  {/* Blue */}
                                  <div style={{
                                      background: (buttonCheckState[`${id}-blue-1`] || buttonCheckState[`${id}-blue-2`]) ? '#00f' : '#001',
                                      color: '#fff', textAlign:'center', padding:'10px', borderRadius:'4px',
                                      border: '1px solid #005', transition: 'background 0.1s'
                                  }}>청 (BLUE)</div>
                              </div>
                          </div>
                      ))}
                  </div>
                  <div style={{marginTop:'20px', textAlign:'center'}}>
                      <button onClick={() => setShowButtonCheckModal(false)} style={styles.mainActionBtn}>점검 완료 (Close)</button>
                  </div>
              </div>
          </div>
      )}


      {/* HEADER */}
      <div style={styles.headerBoard}>
        <button onClick={() => setShowHistory(true)} style={styles.scoreBoardTag}>SCORE BOARD (LOG)</button>
        <button onClick={toggleGameMode} style={styles.modeToggleBtn}>
            {gameMode === 'sparring' ? '🥊 대련경기' : '🛡️ 호신술 경기'}
        </button>
        <input 
            value={tournamentName} onChange={e => setTournamentName(e.target.value)}
            style={styles.headerTitleInput} placeholder="대회명을 입력하세요"
        />
        <div style={styles.infoGrid}>
            <div style={styles.infoCell}><span style={{fontSize:'0.8rem', color:'#aaa'}}>No.</span><input value={matchNo} onChange={e => setMatchNo(e.target.value)} style={styles.infoInput}/></div>
            {gameMode === 'sparring' ? (
                [1, 2, 3].map(r => (
                    <div key={r} onClick={() => setCurrentRound(r)} style={{...styles.infoCell, backgroundColor: currentRound === r ? '#fff' : '#000', color: currentRound === r ? '#000' : '#fff', cursor: 'pointer'}}>{r}회전</div>
                ))
            ) : (
                <div style={{...styles.infoCell, flex:3, color:'#FFD700'}}>호신술 경기 (5심제)</div>
            )}
            <div style={styles.infoCell}><input value={weightClass} onChange={e => setWeightClass(e.target.value)} style={{...styles.infoInput, textAlign:'center'}}/></div>
        </div>
      </div>

      {/* LOG HISTORY MODAL */}
      {showHistory && (
          <div style={styles.modalOverlay}>
              <div style={styles.modalContent}>
                  <div style={styles.modalHeader}>
                    <h3 style={{margin:0}}>경기 기록 (Match Log)</h3>
                    <button onClick={() => setShowHistory(false)} style={styles.closeBtn}>X</button>
                  </div>
                  <div style={{display:'flex', marginBottom:'10px', borderBottom:'1px solid #444'}}>
                      <button onClick={() => setHistoryTab('score')} style={{...styles.tabBtn, borderBottom: historyTab === 'score' ? '2px solid #FFD700' : 'none', color: historyTab === 'score' ? '#FFD700' : '#888'}}>득점 기록</button>
                      <button onClick={() => setHistoryTab('input')} style={{...styles.tabBtn, borderBottom: historyTab === 'input' ? '2px solid #FFD700' : 'none', color: historyTab === 'input' ? '#FFD700' : '#888'}}>입력 기록</button>
                  </div>
                  <div style={styles.logList}>
                      {historyTab === 'score' ? (
                          logs.length === 0 ? <p style={{textAlign:'center', color:'#888'}}>득점 기록이 없습니다.</p> : logs.map(log => (
                            <div key={log.id} style={styles.logItem}><span style={styles.logTime}>[{log.time}]</span><span>{log.message}</span></div>
                          ))
                      ) : (
                          buttonLogs.length === 0 ? <p style={{textAlign:'center', color:'#888'}}>입력 기록이 없습니다.</p> : buttonLogs.map(log => (
                            <div key={log.id} style={styles.logItem}><span style={styles.logTime}>[{log.time}]</span><span>{log.message}</span></div>
                          ))
                      )}
                  </div>
                  {/* Moved Sound Button Here */}
                  <div style={{marginTop:'15px', paddingTop:'10px', borderTop:'1px solid #444', display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                      <div style={{fontSize:'0.9rem', color:'#aaa'}}>부저음 설정 (Buzzer Sound)</div>
                       <input 
                        type="file" 
                        ref={fileInputRef} 
                        style={{display:'none'}} 
                        accept="audio/*" 
                        onChange={handleFileChange}
                      />
                      <button 
                        onClick={() => fileInputRef.current?.click()} 
                        style={{...styles.subActionBtn, flex:'0 0 auto', padding:'5px 15px', background:'#333', border:'1px solid #888'}}
                      >
                        {hasCustomSound ? "🔔 부저음 변경 (Changed)" : "🔔 부저음 파일 선택"}
                      </button>
                  </div>
              </div>
          </div>
      )}

      {/* MAIN DISPLAY */}
      <div style={styles.mainDisplay}>
        <div style={{...styles.playerCard, background: '#E60000'}}>
             {redPlayer.disqualified && <div style={styles.dqOverlay}>실격</div>}
             {/* SCORE DISPLAY: Hidden if Hosinsul and not revealed */}
             <div style={styles.bigScore}>
                 {gameMode === 'hosinsul' && !isScoreRevealed ? '0' : redPlayer.score}
             </div>
             <div style={styles.playerInfoBox}>
                 <input value={redPlayer.name} onChange={e => setRedPlayer({...redPlayer, name: e.target.value})} style={styles.playerName} placeholder="RED 선수명"/>
                 <input value={redPlayer.region} onChange={e => setRedPlayer({...redPlayer, region: e.target.value})} style={styles.playerRegion} placeholder="소속"/>
             </div>
             {gameMode === 'sparring' && (
                 <div style={{position:'absolute', top:'20px', left:'20px', display:'flex', gap:'15px'}}>
                    <div style={styles.penaltyIndicatorGroup}><div style={styles.penaltyLabel}>감점</div>{renderCircles(redPlayer.gamjeom, '#ff0000')}</div>
                    <div style={styles.penaltyIndicatorGroup}><div style={styles.penaltyLabel}>경고</div>{renderCircles(redPlayer.kyonggo, '#FFD700')}</div>
                 </div>
             )}
        </div>

        <div style={{...styles.playerCard, background: '#0047BB'}}>
             {bluePlayer.disqualified && <div style={styles.dqOverlay}>실격</div>}
             <div style={styles.bigScore}>
                 {gameMode === 'hosinsul' && !isScoreRevealed ? '0' : bluePlayer.score}
             </div>
             <div style={styles.playerInfoBox}>
                 <input value={bluePlayer.name} onChange={e => setBluePlayer({...bluePlayer, name: e.target.value})} style={styles.playerName} placeholder="BLUE 선수명"/>
                 <input value={bluePlayer.region} onChange={e => setBluePlayer({...bluePlayer, region: e.target.value})} style={styles.playerRegion} placeholder="소속"/>
             </div>
             {gameMode === 'sparring' && (
                 <div style={{position:'absolute', top:'20px', right:'20px', display:'flex', gap:'15px'}}>
                    <div style={styles.penaltyIndicatorGroup}><div style={styles.penaltyLabel}>경고</div>{renderCircles(bluePlayer.kyonggo, '#FFD700')}</div>
                    <div style={styles.penaltyIndicatorGroup}><div style={styles.penaltyLabel}>감점</div>{renderCircles(bluePlayer.gamjeom, '#ff0000')}</div>
                 </div>
             )}
        </div>

        {gameMode === 'sparring' && (
            <div style={styles.centerOverlay}>
                <div style={styles.roundBox}>
                    {isResting ? (
                        <div style={{display:'flex', flexDirection:'column', alignItems:'center', lineHeight:1}}>
                            <span style={{fontSize:'0.8rem'}}>휴식</span><span style={{fontSize:'1.3rem', color:'#d00'}}>{(restTimeLeft/10).toFixed(1)}</span>
                        </div>
                    ) : (!isRunning && !finalResultText && timeLeft > 0 && timeLeft < roundDuration * 10) ? <span style={{fontSize:'1.4rem'}}>정지</span> : currentRound}
                </div>
                <div style={styles.timerBox}>{formatTime(timeLeft)}</div>
                {finalResultText && (
                    <div style={finalResultText === "경기 종료" ? styles.timeOverBanner : styles.resultBanner}>
                        {finalResultText}
                    </div>
                )}
            </div>
        )}

        {/* Center Overlay for Hosinsul Result */}
        {gameMode === 'hosinsul' && finalResultText && (
            <div style={styles.centerOverlay}>
                 <div style={styles.resultBanner}>{finalResultText}</div>
            </div>
        )}
      </div>

      {/* CONTROL PANEL */}
      <div style={styles.controlPanel}>
        <div style={styles.controlGroupRed}>
            <div style={styles.controlHeader}>홍 (RED)</div>
            
            {/* SPARRING ONLY: Score Adjustment & Penalty */}
            {gameMode === 'sparring' && (
                <>
                <div style={{display:'flex', justifyContent:'flex-start', width:'100%', marginBottom:'5px', paddingLeft:'2px'}}>
                    <div style={{display:'flex', alignItems:'center', gap:'5px'}}>
                        <span style={{fontSize:'0.8rem', color:'#ffb3b3'}}>점수</span>
                        <button onClick={() => adjustScore('red', -1)} style={styles.miniBtn}>-</button><button onClick={() => adjustScore('red', 1)} style={styles.miniBtn}>+</button>
                    </div>
                </div>
                <div style={styles.penaltyControlRow}>
                    <div style={{display:'flex', alignItems:'center', gap:'5px'}}><span style={{fontSize:'0.8rem'}}>감점</span><button onClick={() => handleGamjeom('red', -1)} style={styles.miniBtn}>-</button><button onClick={() => handleGamjeom('red', 1)} style={styles.miniBtn}>+</button></div>
                    <div style={{display:'flex', alignItems:'center', gap:'5px'}}><span style={{fontSize:'0.8rem'}}>경고</span><button onClick={() => handleKyonggo('red', -1)} style={styles.miniBtn}>-</button><button onClick={() => handleKyonggo('red', 1)} style={styles.miniBtn}>+</button></div>
                </div>
                </>
            )}

            {/* Judges 1-3 for Sparring, 1-5 for Hosinsul */}
            {/* HIDE JUDGE BUTTONS IN HOSINSUL UNTIL REVEALED */}
            <div style={{display:'flex', gap:'5px', marginTop:'10px'}}>
                {redJudges.slice(0, gameMode === 'hosinsul' ? 5 : 3).map(j => { 
                    if (gameMode === 'hosinsul' && !isScoreRevealed) return <div key={j.id} style={{flex:1, height:'50px'}}></div>; // Placeholder
                    const { style, text } = getJudgeBtnStyle(j, 'red'); 
                    return <button key={j.id} onClick={() => toggleJudge('red', j.id)} style={style}>{text}</button>; 
                })}
            </div>
            
            {/* SPARRING ONLY: Manual Score Buttons */}
            {gameMode === 'sparring' && (
                <div style={{marginTop:'10px', width:'100%', display:'flex', gap:'5px'}}>
                    <button onClick={() => updateScore('red', 1)} disabled={redJudges.filter(j=>j.active).length < 2} style={{...styles.scoreBtn, background: '#900', opacity: redJudges.filter(j=>j.active).length < 2 ? 0.3 : 1}}>득점 +1</button>
                    <button onClick={() => updateScore('red', 2)} disabled={redJudges.filter(j=>j.active).length < 2} style={{...styles.scoreBtn, background: '#900', opacity: redJudges.filter(j=>j.active).length < 2 ? 0.3 : 1}}>득점 +2</button>
                </div>
            )}
        </div>

        <div style={styles.controlGroupCenter}>
            <div style={styles.controlHeader}>경기 운영</div>
            
            {/* HOSINSUL SPECIFIC CENTER CONTROLS */}
            {gameMode === 'hosinsul' && (
                <div style={{width:'100%', marginBottom:'10px'}}>
                    <div style={{display:'flex', justifyContent:'space-between', marginBottom:'10px', padding:'0 5px'}}>
                        {[1, 2, 3, 4, 5].map(id => {
                            const voted = getJudgeVotingStatus(id);
                            return (
                                <div key={id} style={{
                                    width:'30px', height:'30px', borderRadius:'50%', 
                                    background: voted ? '#0f0' : '#444', color: voted ? '#000' : '#888',
                                    display:'flex', alignItems:'center', justifyContent:'center',
                                    fontWeight:'bold', fontSize:'0.8rem', border: voted ? '2px solid #fff' : '1px solid #666'
                                }}>
                                    {id}
                                </div>
                            );
                        })}
                    </div>
                    
                    <button 
                        onClick={() => setIsScoreRevealed(!isScoreRevealed)} 
                        style={{
                            ...styles.mainActionBtn, 
                            background: isScoreRevealed ? '#555' : '#FFD700', 
                            color: isScoreRevealed ? '#fff' : '#000',
                            border: isScoreRevealed ? '1px solid #777' : 'none',
                            marginBottom: '10px',
                            boxShadow: isScoreRevealed ? 'none' : '0 0 10px rgba(255, 215, 0, 0.5)'
                        }}
                    >
                        {isScoreRevealed ? '결과 숨기기' : '✨ 판정 공개 (Reveal)'}
                    </button>
                </div>
            )}

            {/* SPARRING ONLY: Time Controls */}
            {gameMode === 'sparring' && (
                <>
                <div style={{display:'flex', gap:'5px', width:'100%', marginBottom:'10px', alignItems: 'center'}}>
                    <span style={{fontSize:'0.8rem', color:'#aaa'}}>시간:</span>
                    <button onClick={() => { setRoundDuration(60); setTimeLeft(600); setIsRunning(false); }} style={{...styles.subActionBtn, background: roundDuration === 60 ? '#666' : '#333', color: roundDuration === 60 ? '#fff' : '#ccc', flex: 1}}>1분</button>
                    <button onClick={() => { setRoundDuration(120); setTimeLeft(1200); setIsRunning(false); }} style={{...styles.subActionBtn, background: roundDuration === 120 ? '#666' : '#333', color: roundDuration === 120 ? '#fff' : '#ccc', flex: 1}}>2분</button>
                </div>
                <div style={{display:'flex', gap:'10px', width:'100%', marginBottom:'10px'}}>
                    <button onClick={handleStartPause} style={styles.mainActionBtn}>{isRunning ? '일시정지' : '시작'}</button>
                    <button onClick={handleRest} style={{...styles.mainActionBtn, background:'#555', color:'#fff', flex: 0.4, fontSize:'1rem'}}>휴식</button>
                </div>
                </>
            )}

            <div style={{display:'flex', gap:'5px', width:'100%'}}>
                 {gameMode === 'sparring' && <button onClick={() => {setIsRunning(false); setTimeLeft(roundDuration * 10);}} style={styles.subActionBtn}>시간리셋</button>}
                 <button onClick={resetMatch} style={{...styles.subActionBtn, color:'#ff8888'}}>경기 초기화</button>
            </div>
            
            {/* Wireless Button & Status */}
            <div style={{marginTop:'10px', width:'100%', display:'flex', gap:'5px'}}>
                 <button onClick={() => setShowConnectModal(true)} style={{...styles.subActionBtn, background:'#333', border:'1px solid #FFD700', color:'#FFD700', flex: 1, padding:'8px'}}>
                    📡 무선 연결
                 </button>
                 <button onClick={() => setShowButtonCheckModal(true)} style={{...styles.subActionBtn, background:'#333', border:'1px solid #aaa', color:'#fff', flex: 1, padding:'8px'}}>
                    🎮 버튼 점검
                 </button>
            </div>
             {/* Mini Status Indicators in Main Panel */}
             <div style={{display:'flex', justifyContent:'center', gap:'5px', marginTop:'5px', fontSize:'0.7rem', color:'#888', flexWrap:'wrap'}}>
                 {[1, 2, 3, 4, 5].map(id => (
                    <div key={id} style={{display:'flex', alignItems:'center', gap:'3px', color: judgeConnectionStatus[id] ? '#0f0' : '#555'}}>
                        <div style={{width:'6px', height:'6px', borderRadius:'50%', background: judgeConnectionStatus[id] ? '#0f0' : '#555'}}></div>
                        부심{id}
                    </div>
                 ))}
             </div>
            
            <div style={{height:'30px', width:'100%', background:'#222', marginTop:'5px', overflowY:'auto', padding:'5px', fontSize:'0.75rem', fontFamily:'monospace'}}>
                {logs.map(log => <div key={log.id} style={{borderBottom:'1px solid #333', padding:'2px'}}>[{log.time}] {log.message}</div>)}
            </div>
        </div>

        <div style={styles.controlGroupBlue}>
            <div style={styles.controlHeader}>청 (BLUE)</div>
            
             {/* SPARRING ONLY: Score Adjustment & Penalty */}
            {gameMode === 'sparring' && (
                <>
                <div style={{display:'flex', justifyContent:'flex-start', width:'100%', marginBottom:'5px', paddingLeft:'2px'}}>
                    <div style={{display:'flex', alignItems:'center', gap:'5px'}}>
                        <span style={{fontSize:'0.8rem', color:'#add8e6'}}>점수</span>
                        <button onClick={() => adjustScore('blue', -1)} style={styles.miniBtn}>-</button><button onClick={() => adjustScore('blue', 1)} style={styles.miniBtn}>+</button>
                    </div>
                </div>
                <div style={styles.penaltyControlRow}>
                    <div style={{display:'flex', alignItems:'center', gap:'5px'}}><span style={{fontSize:'0.8rem'}}>감점</span><button onClick={() => handleGamjeom('blue', -1)} style={styles.miniBtn}>-</button><button onClick={() => handleGamjeom('blue', 1)} style={styles.miniBtn}>+</button></div>
                    <div style={{display:'flex', alignItems:'center', gap:'5px'}}><span style={{fontSize:'0.8rem'}}>경고</span><button onClick={() => handleKyonggo('blue', -1)} style={styles.miniBtn}>-</button><button onClick={() => handleKyonggo('blue', 1)} style={styles.miniBtn}>+</button></div>
                </div>
                </>
            )}

            {/* Judges 1-3 for Sparring, 1-5 for Hosinsul */}
            {/* HIDE JUDGE BUTTONS IN HOSINSUL UNTIL REVEALED */}
            <div style={{display:'flex', gap:'5px', marginTop:'10px'}}>
                {blueJudges.slice(0, gameMode === 'hosinsul' ? 5 : 3).map(j => { 
                    if (gameMode === 'hosinsul' && !isScoreRevealed) return <div key={j.id} style={{flex:1, height:'50px'}}></div>; // Placeholder
                    const { style, text } = getJudgeBtnStyle(j, 'blue'); 
                    return <button key={j.id} onClick={() => toggleJudge('blue', j.id)} style={style}>{text}</button>; 
                })}
            </div>

            {/* SPARRING ONLY: Manual Score Buttons */}
            {gameMode === 'sparring' && (
                <div style={{marginTop:'10px', width:'100%', display:'flex', gap:'5px'}}>
                    <button onClick={() => updateScore('blue', 1)} disabled={blueJudges.filter(j=>j.active).length < 2} style={{...styles.scoreBtn, background: '#003366', opacity: blueJudges.filter(j=>j.active).length < 2 ? 0.3 : 1}}>득점 +1</button>
                    <button onClick={() => updateScore('blue', 2)} disabled={blueJudges.filter(j=>j.active).length < 2} style={{...styles.scoreBtn, background: '#003366', opacity: blueJudges.filter(j=>j.active).length < 2 ? 0.3 : 1}}>득점 +2</button>
                </div>
            )}
        </div>
      </div>
    </div>
  );
};

// --- Styles ---
const styles: Record<string, React.CSSProperties> = {
  appContainer: {
    display: 'flex', flexDirection: 'column', height: '100vh',
    backgroundColor: '#000', fontFamily: '"Noto Sans KR", sans-serif',
    color: 'white', overflow: 'hidden'
  },
  headerBoard: {
    height: '140px', backgroundColor: '#000',
    display: 'flex', flexDirection: 'column',
    position: 'relative', borderBottom: '2px solid #333'
  },
  scoreBoardTag: {
    position: 'absolute', top: '5px', left: '10px', 
    backgroundColor: 'black', color: 'white', fontSize: '1.2rem', 
    fontWeight: '900', fontFamily: 'Oswald', zIndex: 10,
    border: '2px solid #333', cursor: 'pointer', padding: '5px 10px'
  },
  modeToggleBtn: {
    position: 'absolute', top: '5px', right: '10px',
    backgroundColor: '#333', color: '#FFD700', fontSize: '1.1rem',
    fontWeight: 'bold', zIndex: 10, border: '1px solid #FFD700',
    cursor: 'pointer', padding: '5px 15px', borderRadius: '20px'
  },
  headerTitleInput: {
    flex: 1, backgroundColor: 'transparent', border: 'none',
    color: 'white', fontSize: '2.5rem', textAlign: 'center',
    fontWeight: 'bold', width: '100%', outline: 'none', marginTop: '10px'
  },
  infoGrid: {
    height: '40px', display: 'flex', borderTop: '2px solid #333',
    width: '80%', margin: '0 auto', borderLeft: '2px solid #333', borderRight: '2px solid #333'
  },
  infoCell: {
    flex: 1, borderRight: '1px solid #333', display: 'flex',
    alignItems: 'center', justifyContent: 'center', background: '#000',
    fontSize: '1rem', fontWeight: 'bold'
  },
  infoInput: {
    background: 'transparent', border: 'none', color: '#fff', 
    textAlign: 'center', width: '60px', fontSize: '1rem', fontWeight: 'bold',
    outline: 'none'
  },
  modalOverlay: {
    position: 'fixed', top:0, left:0, width:'100%', height:'100%',
    backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 100,
    display: 'flex', justifyContent: 'center', alignItems: 'center'
  },
  modalContent: {
    width: '600px', maxHeight: '80%', backgroundColor: '#222', 
    border: '2px solid #555', borderRadius: '10px', padding: '20px',
    display: 'flex', flexDirection: 'column', color: 'white'
  },
  modalInput: {
    padding: '10px', fontSize: '1.2rem', background: '#333', border: '1px solid #555', color: 'white'
  },
  modalHeader: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: '10px', borderBottom: '1px solid #444', paddingBottom: '10px'
  },
  tabBtn: {
    flex: 1, padding: '10px', background: 'transparent', border: 'none',
    fontSize: '1.1rem', fontWeight: 'bold', cursor: 'pointer'
  },
  closeBtn: {
    background: 'transparent', border: '1px solid #888', color: '#fff',
    cursor: 'pointer', fontSize: '1.2rem', padding: '5px 10px', borderRadius: '4px'
  },
  logList: {
    flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '5px'
  },
  logItem: {
    padding: '8px', borderBottom: '1px solid #333', display: 'flex', gap: '10px', alignItems: 'center'
  },
  logTime: {
    color: '#FFD700', fontWeight: 'bold', fontFamily: 'monospace'
  },
  mainDisplay: {
    flex: 3, display: 'flex', position: 'relative'
  },
  playerCard: {
    flex: 1, display: 'flex', flexDirection: 'column', 
    alignItems: 'center', justifyContent: 'center', position: 'relative'
  },
  bigScore: {
    fontSize: '20rem', fontWeight: 'bold', fontFamily: 'Oswald',
    lineHeight: 1, textShadow: '5px 5px 0px rgba(0,0,0,0.3)'
  },
  playerInfoBox: {
    position: 'absolute', bottom: '20px', 
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    width: '80%'
  },
  playerName: {
    background: 'transparent', border: 'none', color: 'white',
    fontSize: '3rem', fontWeight: 'bold', textAlign: 'center', width: '100%',
    textShadow: '2px 2px 4px rgba(0,0,0,0.5)', outline: 'none'
  },
  playerRegion: {
    background: 'transparent', border: 'none', color: 'rgba(255,255,255,0.8)',
    fontSize: '1.5rem', textAlign: 'center', width: '100%', outline: 'none'
  },
  centerOverlay: {
    position: 'absolute', top: '50%', left: '50%', 
    transform: 'translate(-50%, -50%)',
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    zIndex: 20
  },
  roundBox: {
    backgroundColor: 'white', color: 'black', 
    fontSize: '2rem', fontWeight: 'bold', 
    minWidth: '50px', height: '50px', padding: '0 5px',
    display: 'flex', 
    alignItems: 'center', justifyContent: 'center',
    border: '2px solid black', marginBottom: '-2px'
  },
  timerBox: {
    backgroundColor: 'black', color: '#FFD700',
    border: '2px solid #FFD700', padding: '10px 30px',
    fontSize: '5rem', fontFamily: 'Oswald', fontWeight: 'bold',
    lineHeight: 1, boxShadow: '0 0 20px rgba(0,0,0,0.8)'
  },
  resultBanner: {
    marginTop: '20px', background: '#fff', color: '#d00',
    padding: '10px 20px', fontSize: '2rem', fontWeight: '900',
    border: '5px solid #d00', whiteSpace: 'nowrap',
    animation: 'pulse 1s infinite'
  },
  timeOverBanner: {
    marginTop: '20px', background: '#E60000', color: '#fff',
    padding: '10px 30px', fontSize: '3rem', fontWeight: '900',
    border: '5px solid #fff', whiteSpace: 'nowrap',
    animation: 'blink 1s infinite',
    boxShadow: '0 0 20px rgba(255, 0, 0, 0.9)'
  },
  dqOverlay: {
    position: 'absolute', fontSize: '8rem', color: 'red',
    border: '10px solid red', padding: '20px', transform: 'rotate(-15deg)',
    fontWeight: '900', background: 'rgba(0,0,0,0.8)', zIndex: 15
  },
  penaltyIndicatorGroup: {
    display: 'flex', flexDirection: 'column', alignItems: 'center'
  },
  penaltyLabel: {
    fontSize: '0.8rem', marginBottom: '2px', fontWeight: 'bold', 
    textShadow: '1px 1px 2px black'
  },
  controlPanel: {
    height: '220px', backgroundColor: '#181818', borderTop: '4px solid #333',
    display: 'flex', padding: '10px', gap: '10px'
  },
  controlGroupRed: {
    flex: 1.2, backgroundColor: '#200', padding: '10px', borderRadius: '8px',
    display: 'flex', flexDirection: 'column', border: '1px solid #500'
  },
  controlGroupBlue: {
    flex: 1.2, backgroundColor: '#001', padding: '10px', borderRadius: '8px',
    display: 'flex', flexDirection: 'column', border: '1px solid #005'
  },
  controlGroupCenter: {
    flex: 1.5, backgroundColor: '#222', padding: '10px', borderRadius: '8px',
    display: 'flex', flexDirection: 'column', alignItems: 'center', border: '1px solid #444'
  },
  controlHeader: {
    fontSize: '0.9rem', color: '#aaa', marginBottom: '5px', 
    textAlign: 'center', width: '100%', borderBottom: '1px solid rgba(255,255,255,0.1)'
  },
  penaltyControlRow: {
    display: 'flex', justifyContent: 'space-between', width: '100%', marginBottom: '5px'
  },
  miniBtn: {
    width: '24px', height: '24px', padding: 0, fontSize: '1rem', 
    cursor: 'pointer', background: '#444', color: '#fff', border: 'none', borderRadius: '4px'
  },
  judgeBtn: {
    flex: 1, padding: '15px 0', cursor: 'pointer', color: '#fff', 
    fontSize: '1rem', fontWeight: 'bold', borderRadius: '4px'
  },
  scoreBtn: {
    flex: 1, padding: '10px 0', cursor: 'pointer', color: '#fff',
    fontSize: '1.2rem', fontWeight: 'bold', border: '1px solid rgba(255,255,255,0.3)',
    borderRadius: '4px'
  },
  mainActionBtn: {
    flex: 1, padding: '10px', fontSize: '1.2rem', fontWeight: 'bold',
    background: '#eee', color: '#000', cursor: 'pointer', border: 'none', borderRadius: '4px'
  },
  subActionBtn: {
    flex: 1, padding: '5px', fontSize: '0.9rem',
    background: '#333', color: '#ccc', cursor: 'pointer', border: '1px solid #555', borderRadius: '4px'
  },
  // Remote Control Styles
  remoteBtn: {
    flex: 1, fontSize: '3rem', fontWeight: '900', color: 'white',
    borderRadius: '10px', cursor: 'pointer', display:'flex', alignItems:'center', justifyContent:'center',
    touchAction: 'manipulation' // prevent double tap zoom
  }
};

const container = document.getElementById('root');
const root = createRoot(container!);
root.render(<App />);
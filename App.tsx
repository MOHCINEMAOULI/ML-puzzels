
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GameStatus, GameState, Language, Category, Player, Question, GameMode } from './types';
import { translations } from './translations';
import { fetchQuestions } from './services/geminiService';
import ComicButton from './components/ComicButton';
import ComicCard from './components/ComicCard';
import Peer, { DataConnection } from 'peerjs';

const INITIAL_TIMER = 30;
const ROUND_SIZE = 20;

// Sound Assets (Royalty Free Public URLs)
const SOUNDS = {
  click: 'https://assets.mixkit.co/active_storage/sfx/2571/2571-preview.mp3',
  correct: 'https://assets.mixkit.co/active_storage/sfx/1435/1435-preview.mp3',
  wrong: 'https://assets.mixkit.co/active_storage/sfx/2955/2955-preview.mp3',
  bgm: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3' // Placeholder energetic track
};

const App: React.FC = () => {
  const [state, setState] = useState<GameState>({
    status: GameStatus.START,
    mode: 'local',
    language: 'en',
    category: 'riddles',
    players: [],
    currentPlayerIndex: 0,
    currentQuestionIndex: 0,
    questions: [],
    timer: INITIAL_TIMER,
    totalRounds: 1,
  });

  const [loading, setLoading] = useState(false);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [revealAnswer, setRevealAnswer] = useState(false);
  const [isCorrect, setIsCorrect] = useState<boolean | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [showQuitModal, setShowQuitModal] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<{sender: string, text: string}[]>([]);
  const [chatInput, setChatInput] = useState('');

  const [numPlayers, setNumPlayers] = useState(2);
  const [playerNames, setPlayerNames] = useState(['', '', '', '']);
  const [selectedCat, setSelectedCat] = useState<Category>('riddles');
  const [selectedLang, setSelectedLang] = useState<Language>('en');
  const [inputRoomCode, setInputRoomCode] = useState('');

  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const isHostRef = useRef(false);
  const bgmRef = useRef<HTMLAudioElement | null>(null);

  const t = translations[state.language];
  const isRtl = state.language === 'ar';

  // Audio Logic
  const playSfx = useCallback((type: keyof typeof SOUNDS) => {
    if (isMuted) return;
    const audio = new Audio(SOUNDS[type]);
    audio.volume = type === 'bgm' ? 0.3 : 0.6;
    audio.play().catch(() => {});
  }, [isMuted]);

  useEffect(() => {
    if (!bgmRef.current) {
      bgmRef.current = new Audio(SOUNDS.bgm);
      bgmRef.current.loop = true;
      bgmRef.current.volume = 0.2;
    }
    if (!isMuted && (state.status === GameStatus.PLAYING || state.status === GameStatus.SETUP)) {
      bgmRef.current.play().catch(() => {});
    } else {
      bgmRef.current.pause();
    }
  }, [isMuted, state.status]);

  // Peer Event Handler
  useEffect(() => {
    if (connRef.current) {
      connRef.current.on('data', (data: any) => {
        const payload = data as { type: string; payload: any };
        switch (payload.type) {
          case 'START_GAME':
            setState(prev => ({ 
              ...prev, 
              status: GameStatus.PLAYING, 
              questions: payload.payload.questions,
              players: payload.payload.players,
              category: payload.payload.category,
              language: payload.payload.language
            }));
            break;
          case 'ANSWER':
            handleAnswer(payload.payload.answer, true);
            break;
          case 'NEXT':
            handleNextQuestion(true);
            break;
          case 'CHAT':
            setChatMessages(prev => [...prev, { sender: 'Opponent', text: payload.payload.text }]);
            if (!chatOpen) playSfx('click');
            break;
          case 'QUIT':
            resetGame();
            break;
        }
      });
    }
  }, [state.status, state.currentQuestionIndex, chatOpen, playSfx]);

  useEffect(() => {
    let interval: number;
    if (state.status === GameStatus.PLAYING && state.timer > 0 && !revealAnswer) {
      interval = window.setInterval(() => {
        setState(prev => ({ ...prev, timer: prev.timer - 1 }));
      }, 1000);
    } else if (state.timer === 0 && state.status === GameStatus.PLAYING && !revealAnswer) {
      setRevealAnswer(true);
      setIsCorrect(false);
      playSfx('wrong');
    }
    return () => clearInterval(interval);
  }, [state.status, state.timer, revealAnswer, playSfx]);

  const handleStartGame = () => { playSfx('click'); setState(prev => ({ ...prev, status: GameStatus.MODE_SELECT })); };
  
  const sendChatMessage = () => {
    if (!chatInput.trim() || !connRef.current) return;
    const msg = { sender: 'Me', text: chatInput };
    setChatMessages(prev => [...prev, msg]);
    connRef.current.send({ type: 'CHAT', payload: { text: chatInput } });
    setChatInput('');
    playSfx('click');
  };

  const initHost = () => {
    playSfx('click');
    isHostRef.current = true;
    const randomCode = Math.floor(1000 + Math.random() * 9000).toString();
    const peer = new Peer(`ML-${randomCode}`);
    peerRef.current = peer;
    peer.on('open', (id) => {
      const code = id.replace('ML-', '');
      setState(prev => ({ ...prev, status: GameStatus.SETUP, mode: 'remote', roomCode: code }));
    });
    peer.on('connection', (conn) => {
      connRef.current = conn;
      setState(prev => ({ ...prev, status: GameStatus.REMOTE_LOBBY }));
    });
  };

  const initJoin = () => {
    playSfx('click');
    isHostRef.current = false;
    const peer = new Peer();
    peerRef.current = peer;
    peer.on('open', () => {
      const conn = peer.connect(`ML-${inputRoomCode}`);
      connRef.current = conn;
      conn.on('open', () => {
        setState(prev => ({ ...prev, status: GameStatus.REMOTE_LOBBY, mode: 'remote' }));
      });
    });
  };

  const handleSetupComplete = async () => {
    playSfx('click');
    setLoading(true);
    const questions = await fetchQuestions(selectedCat, selectedLang, ROUND_SIZE);
    const finalPlayers = state.mode === 'local' 
      ? Array.from({ length: numPlayers }).map((_, i) => ({ id: i, name: playerNames[i] || `${translations[selectedLang].player} ${i + 1}`, score: 0 }))
      : [
          { id: 'host', name: playerNames[0] || 'Hero 1', score: 0, isHost: true },
          { id: 'guest', name: 'Hero 2', score: 0, isHost: false }
        ];

    const newState = {
      ...state,
      status: GameStatus.PLAYING,
      players: finalPlayers,
      category: selectedCat,
      language: selectedLang,
      questions,
      currentPlayerIndex: 0,
      currentQuestionIndex: 0,
      timer: INITIAL_TIMER
    };

    if (state.mode === 'remote' && connRef.current) {
      connRef.current.send({ type: 'START_GAME', payload: newState });
    }
    setState(newState);
    setLoading(false);
  };

  const handleAnswer = (answer: string, fromRemote = false) => {
    if (revealAnswer) return;
    const currentQ = state.questions[state.currentQuestionIndex];
    const correct = answer.trim().toLowerCase() === currentQ.answer.trim().toLowerCase();
    
    setIsCorrect(correct);
    setSelectedAnswer(answer);
    setRevealAnswer(true);
    playSfx(correct ? 'correct' : 'wrong');

    if (correct) {
      const updatedPlayers = [...state.players];
      if (updatedPlayers[state.currentPlayerIndex]) {
        updatedPlayers[state.currentPlayerIndex].score += 10;
      }
      setState(prev => ({ ...prev, players: updatedPlayers }));
    }

    if (state.mode === 'remote' && !fromRemote && connRef.current) {
      connRef.current.send({ type: 'ANSWER', payload: { answer } });
    }
  };

  const handleNextQuestion = (fromRemote = false) => {
    playSfx('click');
    if (state.currentQuestionIndex + 1 >= ROUND_SIZE) {
      setState(prev => ({ ...prev, status: GameStatus.SUMMARY }));
    } else {
      setState(prev => ({
        ...prev,
        currentQuestionIndex: prev.currentQuestionIndex + 1,
        currentPlayerIndex: (prev.currentPlayerIndex + 1) % prev.players.length,
        timer: INITIAL_TIMER
      }));
      setRevealAnswer(false);
      setSelectedAnswer(null);
      setIsCorrect(null);
    }
    if (state.mode === 'remote' && !fromRemote && connRef.current) {
      connRef.current.send({ type: 'NEXT', payload: {} });
    }
  };

  const resetGame = () => {
    if (connRef.current) connRef.current.send({ type: 'QUIT', payload: {} });
    if (peerRef.current) peerRef.current.destroy();
    setShowQuitModal(false);
    setChatMessages([]);
    setState({
      status: GameStatus.START,
      mode: 'local',
      language: 'en',
      category: 'riddles',
      players: [],
      currentPlayerIndex: 0,
      currentQuestionIndex: 0,
      questions: [],
      timer: INITIAL_TIMER,
      totalRounds: 1,
    });
  };

  const toggleMute = () => {
    setIsMuted(!isMuted);
    playSfx('click');
  };

  // UI Components
  const HUD = () => (
    <div className="flex justify-between items-center gap-2 mb-4">
      <div className="flex gap-2">
        <button onClick={() => { playSfx('click'); setShowQuitModal(true); }} className="bg-red-600 text-white p-2 border-2 border-black font-black text-xs shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] uppercase">
          {t.quit}
        </button>
        <button onClick={toggleMute} className="bg-blue-600 text-white p-2 border-2 border-black font-black text-xs shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] uppercase">
          {isMuted ? t.unmute : t.mute}
        </button>
      </div>
      <div className="flex-1 flex justify-center">
        <div className="bg-white px-4 py-1 border-4 border-black font-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] -rotate-1">
          {t.round} {state.currentQuestionIndex + 1}
        </div>
      </div>
      <div className="bg-yellow-400 px-3 py-1 border-4 border-black font-black text-2xl shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] rotate-1">
        {state.timer}s
      </div>
    </div>
  );

  const QuitModal = () => (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm">
      <ComicCard className="max-w-xs w-full text-center !bg-white">
        <h2 className="text-3xl font-black mb-6 comic-outline text-red-600">{t.quitConfirm}</h2>
        <div className="flex flex-col gap-3">
          <ComicButton onClick={resetGame} color="red">{t.yes}</ComicButton>
          <ComicButton onClick={() => { playSfx('click'); setShowQuitModal(false); }} color="blue">{t.no}</ComicButton>
        </div>
      </ComicCard>
    </div>
  );

  const ChatUI = () => (
    <div className={`fixed bottom-4 ${isRtl ? 'left-4' : 'right-4'} z-50 flex flex-col items-end`}>
      {chatOpen && (
        <div className={`w-72 h-80 bg-white border-4 border-black mb-2 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] flex flex-col ${isRtl ? 'text-right' : 'text-left'}`}>
          <div className="bg-black text-white p-2 font-black flex justify-between items-center">
            <span>{t.chatTitle}</span>
            <button onClick={() => setChatOpen(false)}>X</button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-2 bg-[url('https://www.transparenttextures.com/patterns/paper-fibers.png')]">
            {chatMessages.map((m, i) => (
              <div key={i} className={`p-2 border-2 border-black text-xs font-bold shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] ${m.sender === 'Me' ? 'bg-blue-100 ml-4' : 'bg-red-100 mr-4'}`}>
                <span className="block text-[10px] uppercase opacity-50">{m.sender}</span>
                {m.text}
              </div>
            ))}
          </div>
          <div className="p-2 border-t-4 border-black flex gap-1">
            <input 
              type="text" 
              className="flex-1 border-2 border-black p-1 text-sm font-bold outline-none"
              placeholder={t.chatPlaceholder}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && sendChatMessage()}
            />
            <button onClick={sendChatMessage} className="bg-yellow-400 border-2 border-black px-2 font-black text-xs uppercase">{t.send}</button>
          </div>
        </div>
      )}
      <button 
        onClick={() => { playSfx('click'); setChatOpen(!chatOpen); }} 
        className="w-16 h-16 bg-yellow-400 border-4 border-black rounded-full shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] flex items-center justify-center text-3xl hover:scale-110 transition-transform active:translate-y-1"
      >
        💬
      </button>
    </div>
  );

  return (
    <div className="relative z-0 min-h-screen overflow-y-auto pb-20">
      {showQuitModal && <QuitModal />}
      {state.mode === 'remote' && state.status === GameStatus.PLAYING && <ChatUI />}
      
      {state.status === GameStatus.START && (
        <div className="flex flex-col items-center justify-center min-h-screen text-center p-4">
          <div className="relative mb-8 scale-75 md:scale-100">
            <h1 className="text-[12rem] font-black text-white comic-outline transform -rotate-6 select-none leading-none">ML</h1>
            <div className="absolute -bottom-8 left-1/2 -translate-x-1/2 bg-yellow-400 text-black px-6 py-2 border-4 border-black font-black text-2xl transform rotate-3 whitespace-nowrap shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
              {t.subtitle}
            </div>
          </div>
          <ComicButton onClick={handleStartGame} color="yellow" className="scale-125">{t.startGame}</ComicButton>
        </div>
      )}

      {state.status === GameStatus.MODE_SELECT && (
        <div className="flex flex-col items-center justify-center min-h-screen p-6 gap-6" dir={isRtl ? 'rtl' : 'ltr'}>
          <ComicCard className="w-full max-w-sm !bg-white">
            <h2 className="text-4xl font-black mb-8 text-center comic-outline text-white">{t.subtitle}</h2>
            <div className="flex flex-col gap-4">
              <ComicButton onClick={() => { playSfx('click'); setState(prev => ({ ...prev, status: GameStatus.SETUP, mode: 'local' })); }} color="red" className="w-full">
                {t.localPlay}
              </ComicButton>
              <div className="relative py-4">
                 <div className="absolute inset-0 flex items-center"><div className="w-full border-t-4 border-black"></div></div>
                 <div className="relative flex justify-center"><span className="bg-white px-4 font-black">OR</span></div>
              </div>
              <ComicButton onClick={initHost} color="blue" className="w-full">
                {t.createRoom}
              </ComicButton>
              <div className="flex gap-2">
                <input 
                  type="text" 
                  placeholder={t.enterCode} 
                  className="flex-1 p-3 border-4 border-black font-black uppercase text-center"
                  value={inputRoomCode}
                  onChange={(e) => setInputRoomCode(e.target.value)}
                  maxLength={4}
                />
                <ComicButton onClick={initJoin} color="green" className="!px-4">{t.go}</ComicButton>
              </div>
            </div>
          </ComicCard>
          <ComicButton onClick={() => { playSfx('click'); setState(prev => ({ ...prev, status: GameStatus.START })); }} color="yellow" className="text-sm">BACK</ComicButton>
        </div>
      )}

      {state.status === GameStatus.SETUP && (
        <div className="max-w-md mx-auto min-h-screen p-6 flex flex-col justify-center gap-4" dir={selectedLang === 'ar' ? 'rtl' : 'ltr'}>
          <div className="flex justify-between">
            <button onClick={() => { playSfx('click'); setState(prev => ({ ...prev, status: GameStatus.MODE_SELECT })); }} className="font-black text-white comic-outline">BACK</button>
            <button onClick={toggleMute} className="font-black text-white comic-outline">{isMuted ? 'UNMUTE' : 'MUTE'}</button>
          </div>
          {state.mode === 'remote' && (
            <ComicCard className="!bg-yellow-400">
               <h2 className="text-xl font-black">{t.roomCode}</h2>
               <div className="text-6xl font-black tracking-widest my-2">{state.roomCode}</div>
               <p className="font-bold">{t.waitingForPlayer}</p>
            </ComicCard>
          )}
          <ComicCard className="!bg-white/95">
            <h2 className="text-2xl font-black mb-4 text-red-600">{translations[selectedLang].chooseLanguage}</h2>
            <div className="flex gap-4">
              {['en', 'ar'].map(l => (
                <button key={l} onClick={() => { playSfx('click'); setSelectedLang(l as Language); }} className={`flex-1 p-3 border-4 border-black font-black ${selectedLang === l ? 'bg-blue-600 text-white shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]' : 'bg-white'}`}>
                  {l === 'en' ? 'ENGLISH' : 'عربي'}
                </button>
              ))}
            </div>
          </ComicCard>
          <ComicCard className="!bg-white/95">
            <h2 className="text-2xl font-black mb-4 text-blue-600">{translations[selectedLang].chooseCategory}</h2>
            <div className="flex flex-col gap-3">
              {['riddles', 'capitals'].map(c => (
                <button key={c} onClick={() => { playSfx('click'); setSelectedCat(c as Category); }} className={`p-4 border-4 border-black font-black text-xl text-left ${selectedCat === c ? 'bg-red-500 text-white shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]' : 'bg-white'}`}>
                  {translations[selectedLang][c as Category]}
                </button>
              ))}
            </div>
          </ComicCard>
          <ComicButton onClick={handleSetupComplete} color="yellow" className="w-full py-6 mt-4" disabled={state.mode === 'remote'}>
            {state.mode === 'local' ? translations[selectedLang].go : translations[selectedLang].waitingForPlayer}
          </ComicButton>
        </div>
      )}

      {state.status === GameStatus.REMOTE_LOBBY && (
        <div className="flex flex-col items-center justify-center min-h-screen p-6" dir={isRtl ? 'rtl' : 'ltr'}>
           <ComicCard className="w-full max-w-sm text-center">
              <h2 className="text-4xl font-black text-green-600 mb-4">{t.connected}</h2>
              <p className="text-xl font-bold mb-8">Room: {state.roomCode || inputRoomCode}</p>
              {isHostRef.current ? (
                <ComicButton onClick={handleSetupComplete} color="yellow" className="w-full">{t.go}</ComicButton>
              ) : (
                <div className="p-6 border-4 border-black bg-gray-100 font-black animate-pulse">{t.waitingForPlayer}</div>
              )}
           </ComicCard>
        </div>
      )}

      {state.status === GameStatus.PLAYING && (
        <div className="p-4 flex flex-col min-h-screen gap-4 max-w-2xl mx-auto" dir={isRtl ? 'rtl' : 'ltr'}>
          <HUD />
          {/* Active Player Card */}
          <div className={`bg-white border-4 border-black p-4 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] flex justify-between items-center transform ${state.mode === 'remote' && ((isHostRef.current && state.players[state.currentPlayerIndex]?.id === 'host') || (!isHostRef.current && state.players[state.currentPlayerIndex]?.id === 'guest')) ? 'scale-105 border-green-500' : ''}`}>
            <div>
              <span className="text-xs font-black block text-blue-600">{t.player}</span>
              <span className="text-2xl font-black">{state.players[state.currentPlayerIndex]?.name}</span>
            </div>
            <div className="text-right">
              <span className="text-xs font-black block text-red-600">{t.score}</span>
              <span className="text-3xl font-black">{state.players[state.currentPlayerIndex]?.score}</span>
            </div>
          </div>

          <ComicCard className="flex-grow flex flex-col justify-center items-center text-center !p-8 !bg-white">
            <p className="text-3xl font-black leading-tight mb-8">{state.questions[state.currentQuestionIndex]?.text}</p>
            <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-4">
              {state.questions[state.currentQuestionIndex]?.options?.map((opt, i) => (
                <button
                  key={i}
                  disabled={revealAnswer}
                  onClick={() => handleAnswer(opt)}
                  className={`p-4 border-4 border-black font-black text-lg transition-all ${revealAnswer ? (opt.trim().toLowerCase() === state.questions[state.currentQuestionIndex].answer.trim().toLowerCase() ? 'bg-green-500 text-white' : (opt === selectedAnswer ? 'bg-red-500 text-white' : 'bg-gray-200')) : 'bg-white hover:bg-yellow-200 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]'}`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </ComicCard>

          {revealAnswer && (
            <div className="flex flex-col gap-4 animate-pop">
               <div className={`p-4 border-4 border-black text-white text-center text-4xl font-black comic-outline ${isCorrect ? 'bg-green-500' : 'bg-red-500'}`}>
                  {isCorrect ? t.correct : t.wrong}
               </div>
               <ComicButton onClick={() => handleNextQuestion()} color="yellow" className="w-full py-4 text-2xl">{t.next}</ComicButton>
            </div>
          )}
        </div>
      )}

      {state.status === GameStatus.SUMMARY && (
        <div className="flex flex-col items-center justify-center min-h-screen p-6" dir={isRtl ? 'rtl' : 'ltr'}>
          <h1 className="text-8xl font-black text-yellow-400 comic-outline transform rotate-3">{t.winner}</h1>
          <ComicCard className="w-full max-w-lg my-8 !bg-white/95">
            {state.players.sort((a,b) => b.score - a.score).map((p, i) => (
              <div key={p.id} className="flex justify-between items-center p-4 border-2 border-black mb-2 bg-white">
                <span className="text-2xl font-black">{i + 1}. {p.name}</span>
                <span className="text-3xl font-black text-red-600">{p.score}</span>
              </div>
            ))}
          </ComicCard>
          <ComicButton onClick={resetGame} color="blue" className="scale-125">{t.playAgain}</ComicButton>
        </div>
      )}
    </div>
  );
};

export default App;

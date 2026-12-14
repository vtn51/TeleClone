import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { callApi } from '@/services/api';
import { User } from '@/types';
import { useSocket } from './SocketContext';

export type CallType = 'voice' | 'video';
export type CallStatus = 'idle' | 'calling' | 'ringing' | 'incoming' | 'connecting' | 'connected';

export interface ActiveCallState {
  callId: string;
  conversationId: string;
  peer: User;
  callType: CallType;
  direction: 'outgoing' | 'incoming';
  status: CallStatus;
  startedAt: number;
  connectedAt?: number;
  minimized: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  remoteAudioEnabled: boolean;
  remoteVideoEnabled: boolean;
  remoteScreenSharing: boolean;
}

interface CallContextValue {
  call: ActiveCallState | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  elapsedSeconds: number;
  startCall: (peer: User, conversationId: string, callType: CallType) => Promise<void>;
  acceptCall: () => Promise<void>;
  declineCall: () => void;
  endCall: () => void;
  toggleMute: () => void;
  toggleVideo: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  toggleMinimized: () => void;
}

const CallContext = createContext<CallContextValue | undefined>(undefined);

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

function startRingtone(mode: 'incoming' | 'outgoing'): () => void {
  let ctx: AudioContext | null = null;
  let timer: number | null = null;

  const playTone = (freq1: number, freq2: number, durationMs: number) => {
    try {
      if (!ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        ctx = new AudioCtx();
      }
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + durationMs / 1000);
      gain.connect(ctx.destination);

      for (const freq of [freq1, freq2]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.connect(gain);
        osc.start(now);
        osc.stop(now + durationMs / 1000);
      }
    } catch {
      // Ignore autoplay audio restrictions
    }
  };

  if (mode === 'incoming') {
    playTone(523.25, 659.25, 550);
    timer = window.setInterval(() => playTone(523.25, 659.25, 550), 1800);
  } else {
    playTone(440, 480, 450);
    timer = window.setInterval(() => playTone(440, 480, 450), 2600);
  }

  return () => {
    if (timer) window.clearInterval(timer);
    if (ctx) {
      void ctx.close().catch(() => undefined);
      ctx = null;
    }
  };
}

export const CallProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { socket } = useSocket();
  const queryClient = useQueryClient();

  const [call, setCall] = useState<ActiveCallState | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const callRef = useRef<ActiveCallState | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const pendingOfferRef = useRef<RTCSessionDescriptionInit | null>(null);
  const pendingIceByCallIdRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const iceRestartedRef = useRef<boolean>(false);
  const stopToneRef = useRef<(() => void) | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);

  const updateCallState = useCallback(
    (updater: ActiveCallState | null | ((prev: ActiveCallState | null) => ActiveCallState | null)) => {
      setCall((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        callRef.current = next;
        return next;
      });
    },
    []
  );

  const cleanupCall = useCallback(() => {
    const activeId = callRef.current?.callId;
    if (stopToneRef.current) {
      stopToneRef.current();
      stopToneRef.current = null;
    }
    if (ringTimeoutRef.current) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    pendingOfferRef.current = null;
    iceRestartedRef.current = false;
    if (activeId) {
      pendingIceByCallIdRef.current.delete(activeId);
    }
    setLocalStream(null);
    setRemoteStream(null);
    setElapsedSeconds(0);
    updateCallState(null);
    queryClient.invalidateQueries({ queryKey: ['calls'] });
  }, [queryClient, updateCallState]);

  const flushIceQueue = useCallback(async (pc: RTCPeerConnection, callId: string) => {
    const queue = pendingIceByCallIdRef.current.get(callId);
    if (!queue) return;
    while (queue.length > 0 && pc.remoteDescription) {
      const cand = queue.shift();
      if (!cand) continue;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale ICE candidate
      }
    }
    if (queue.length === 0) {
      pendingIceByCallIdRef.current.delete(callId);
    }
  }, []);

  const loadIceServers = useCallback(async (): Promise<RTCIceServer[]> => {
    try {
      const fetched = await Promise.race<RTCIceServer[]>([
        callApi.getIceServers(),
        new Promise<RTCIceServer[]>((resolve) =>
          window.setTimeout(() => resolve(FALLBACK_ICE_SERVERS), 2000)
        ),
      ]);
      return fetched.length > 0 ? fetched : FALLBACK_ICE_SERVERS;
    } catch {
      return FALLBACK_ICE_SERVERS;
    }
  }, []);

  const markCallConnected = useCallback(() => {
    if (stopToneRef.current) {
      stopToneRef.current();
      stopToneRef.current = null;
    }
    if (ringTimeoutRef.current) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    updateCallState((prev) =>
      prev
        ? {
            ...prev,
            status: 'connected',
            connectedAt: prev.connectedAt || Date.now(),
          }
        : null
    );
  }, [updateCallState]);

  const createPeerConnection = useCallback(
    (callId: string, peerId: string, iceServers: RTCIceServer[]) => {
      const pc = new RTCPeerConnection({
        iceServers,
        iceCandidatePoolSize: 4,
      });
      const inboundStream = new MediaStream();
      setRemoteStream(inboundStream);

      const syncInboundStream = () => {
        setRemoteStream(new MediaStream(inboundStream.getTracks()));
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && socket) {
          socket.emit('call:ice-candidate', {
            callId,
            targetUserId: peerId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (event) => {
        const tracksToAdd =
          event.streams && event.streams[0] ? event.streams[0].getTracks() : [event.track];
        for (const track of tracksToAdd) {
          if (!inboundStream.getTracks().some((t) => t.id === track.id)) {
            inboundStream.addTrack(track);
            track.onunmute = syncInboundStream;
            track.onended = syncInboundStream;
          }
        }
        syncInboundStream();
      };

      const handleStateCheck = async () => {
        const connState = pc.connectionState;
        const iceState = pc.iceConnectionState;

        if (connState === 'connected' || iceState === 'connected' || iceState === 'completed') {
          markCallConnected();
          return;
        }

        if (connState === 'failed' || iceState === 'failed') {
          if (!iceRestartedRef.current && callRef.current?.direction === 'outgoing' && socket) {
            iceRestartedRef.current = true;
            try {
              const offer = await pc.createOffer({ iceRestart: true });
              await pc.setLocalDescription(offer);
              socket.emit('call:renegotiate', {
                callId,
                targetUserId: peerId,
                sdpOffer: offer,
              });
              return;
            } catch {
              // Fall through to failure cleanup
            }
          }
          toast.error('Call connection failed (network/NAT blocked peer-to-peer media)');
          if (socket && callRef.current) {
            socket.emit('call:end', { callId: callRef.current.callId });
          }
          cleanupCall();
        }
      };

      pc.onconnectionstatechange = () => {
        void handleStateCheck();
      };
      pc.oniceconnectionstatechange = () => {
        void handleStateCheck();
      };

      pcRef.current = pc;
      return pc;
    },
    [cleanupCall, markCallConnected, socket]
  );

  const getMediaStream = useCallback(async (withVideo: boolean): Promise<MediaStream> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone/camera access requires HTTPS or localhost');
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: withVideo
          ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
          : false,
      });
    } catch (err) {
      if (withVideo) {
        toast.info('Camera unavailable; continuing with microphone only');
        return navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      }
      throw err;
    }
  }, []);

  const startCall = useCallback(
    async (peer: User, conversationId: string, callType: CallType) => {
      if (!socket || !socket.connected) {
        toast.error('Not connected to server');
        return;
      }
      if (callRef.current) {
        toast.error('Already in an active call');
        return;
      }

      const callId = crypto.randomUUID();
      try {
        const [stream, iceServers] = await Promise.all([
          getMediaStream(callType === 'video'),
          loadIceServers(),
        ]);
        localStreamRef.current = stream;
        setLocalStream(stream);
        const hasVideo = stream.getVideoTracks().length > 0;

        const pc = createPeerConnection(callId, peer._id, iceServers);
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));

        // If caller wants a video call but has no local camera, add recvonly video transceiver so callee can still send video
        if (callType === 'video' && !hasVideo) {
          pc.addTransceiver('video', { direction: 'recvonly' });
        }

        const offer = await pc.createOffer();

        const initialCall: ActiveCallState = {
          callId,
          conversationId,
          peer,
          callType,
          direction: 'outgoing',
          status: 'calling',
          startedAt: Date.now(),
          minimized: false,
          audioEnabled: true,
          videoEnabled: hasVideo,
          screenSharing: false,
          remoteAudioEnabled: true,
          remoteVideoEnabled: callType === 'video',
          remoteScreenSharing: false,
        };
        updateCallState(initialCall);
        stopToneRef.current = startRingtone('outgoing');

        ringTimeoutRef.current = window.setTimeout(() => {
          const cur = callRef.current;
          if (cur && cur.callId === callId && (cur.status === 'calling' || cur.status === 'ringing')) {
            socket.emit('call:cancel', { callId, missed: true });
            toast.info(`${peer.fullName} did not answer`);
            cleanupCall();
          }
        }, 45000);

        // Emit call:initiate BEFORE setLocalDescription so callee has callId registered before ICE candidates arrive
        const initiated = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
          socket.emit(
            'call:initiate',
            {
              callId,
              conversationId,
              calleeId: peer._id,
              callType,
              sdpOffer: offer,
            },
            (res: { ok: boolean; error?: string }) => resolve(res || { ok: false })
          );
        });

        if (!initiated.ok) {
          toast.error(initiated.error || 'Unable to start call');
          cleanupCall();
          return;
        }

        await pc.setLocalDescription(offer);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not access microphone/camera');
        cleanupCall();
      }
    },
    [cleanupCall, createPeerConnection, getMediaStream, loadIceServers, socket, updateCallState]
  );

  const acceptCall = useCallback(async () => {
    const current = callRef.current;
    if (!current || !socket || !pendingOfferRef.current) return;

    if (stopToneRef.current) {
      stopToneRef.current();
      stopToneRef.current = null;
    }

    try {
      const [stream, iceServers] = await Promise.all([
        getMediaStream(current.callType === 'video'),
        loadIceServers(),
      ]);
      localStreamRef.current = stream;
      setLocalStream(stream);
      const hasVideo = stream.getVideoTracks().length > 0;

      const pc = createPeerConnection(current.callId, current.peer._id, iceServers);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      await pc.setRemoteDescription(new RTCSessionDescription(pendingOfferRef.current));
      await flushIceQueue(pc, current.callId);

      const answer = await pc.createAnswer();

      updateCallState((prev) =>
        prev
          ? {
              ...prev,
              status: 'connecting',
              connectedAt: Date.now(),
              videoEnabled: hasVideo,
            }
          : null
      );

      // Emit call:accept BEFORE setLocalDescription so caller receives sdpAnswer before ICE candidates
      socket.emit('call:accept', {
        callId: current.callId,
        callerId: current.peer._id,
        sdpAnswer: answer,
      });

      await pc.setLocalDescription(answer);

      socket.emit('call:media-state', {
        callId: current.callId,
        targetUserId: current.peer._id,
        audioEnabled: true,
        videoEnabled: hasVideo,
        screenSharing: false,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not access microphone/camera');
      socket.emit('call:decline', { callId: current.callId, callerId: current.peer._id });
      cleanupCall();
    }
  }, [
    cleanupCall,
    createPeerConnection,
    flushIceQueue,
    getMediaStream,
    loadIceServers,
    socket,
    updateCallState,
  ]);

  const declineCall = useCallback(() => {
    const current = callRef.current;
    if (!current || !socket) {
      cleanupCall();
      return;
    }
    socket.emit('call:decline', { callId: current.callId, callerId: current.peer._id });
    cleanupCall();
  }, [cleanupCall, socket]);

  const endCall = useCallback(() => {
    const current = callRef.current;
    if (!current || !socket) {
      cleanupCall();
      return;
    }
    if (
      current.direction === 'outgoing' &&
      (current.status === 'calling' || current.status === 'ringing')
    ) {
      socket.emit('call:cancel', { callId: current.callId, missed: false });
    } else if (current.direction === 'incoming' && current.status === 'incoming') {
      socket.emit('call:decline', { callId: current.callId, callerId: current.peer._id });
    } else {
      socket.emit('call:end', { callId: current.callId, durationSeconds: elapsedSeconds });
    }
    cleanupCall();
  }, [cleanupCall, elapsedSeconds, socket]);

  const emitMediaState = useCallback(
    (next: { audioEnabled: boolean; videoEnabled: boolean; screenSharing: boolean }) => {
      const current = callRef.current;
      if (!current || !socket) return;
      socket.emit('call:media-state', {
        callId: current.callId,
        targetUserId: current.peer._id,
        ...next,
      });
    },
    [socket]
  );

  const renegotiate = useCallback(
    async (callType?: CallType) => {
      const pc = pcRef.current;
      const current = callRef.current;
      if (!pc || !current || !socket) return;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit('call:renegotiate', {
        callId: current.callId,
        targetUserId: current.peer._id,
        sdpOffer: offer,
        callType,
      });
    },
    [socket]
  );

  const toggleMute = useCallback(() => {
    const current = callRef.current;
    const stream = localStreamRef.current;
    if (!current || !stream) return;
    const nextAudio = !current.audioEnabled;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = nextAudio;
    });
    updateCallState((prev) => (prev ? { ...prev, audioEnabled: nextAudio } : null));
    emitMediaState({
      audioEnabled: nextAudio,
      videoEnabled: current.videoEnabled,
      screenSharing: current.screenSharing,
    });
  }, [emitMediaState, updateCallState]);

  const toggleVideo = useCallback(async () => {
    const current = callRef.current;
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!current || !stream || !pc) return;

    const existingTrack = stream.getVideoTracks()[0];
    if (existingTrack) {
      const nextVideo = !current.videoEnabled;
      existingTrack.enabled = nextVideo;
      updateCallState((prev) => (prev ? { ...prev, videoEnabled: nextVideo } : null));
      emitMediaState({
        audioEnabled: current.audioEnabled,
        videoEnabled: nextVideo,
        screenSharing: current.screenSharing,
      });
      return;
    }

    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      });
      const camTrack = camStream.getVideoTracks()[0];
      stream.addTrack(camTrack);
      setLocalStream(new MediaStream(stream.getTracks()));

      const videoSender = pc
        .getSenders()
        .find((s) => s.track?.kind === 'video' || (!s.track && pc.getTransceivers().some((t) => t.sender === s && t.receiver.track.kind === 'video')));
      if (videoSender) {
        await videoSender.replaceTrack(camTrack);
        const transceiver = pc.getTransceivers().find((t) => t.sender === videoSender);
        if (transceiver && transceiver.direction === 'recvonly') {
          transceiver.direction = 'sendrecv';
        }
      } else {
        pc.addTrack(camTrack, stream);
      }
      await renegotiate('video');

      updateCallState((prev) =>
        prev ? { ...prev, callType: 'video', videoEnabled: true } : null
      );
      emitMediaState({
        audioEnabled: current.audioEnabled,
        videoEnabled: true,
        screenSharing: current.screenSharing,
      });
    } catch {
      toast.error('Unable to turn on camera');
    }
  }, [emitMediaState, renegotiate, updateCallState]);

  const stopScreenShare = useCallback(async () => {
    const current = callRef.current;
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (!current || !pc || !stream) return;

    const camTrack = stream.getVideoTracks()[0] || null;
    const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video' || !s.track);
    if (videoSender && camTrack) {
      await videoSender.replaceTrack(camTrack);
      camTrack.enabled = current.videoEnabled;
    } else if (videoSender) {
      await videoSender.replaceTrack(null);
    }

    setLocalStream(new MediaStream(stream.getTracks()));
    updateCallState((prev) => (prev ? { ...prev, screenSharing: false } : null));
    emitMediaState({
      audioEnabled: current.audioEnabled,
      videoEnabled: current.videoEnabled,
      screenSharing: false,
    });
  }, [emitMediaState, updateCallState]);

  const toggleScreenShare = useCallback(async () => {
    const current = callRef.current;
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!current || !pc || !stream) return;

    if (current.screenSharing) {
      await stopScreenShare();
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error('Screen sharing is not supported in this browser');
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      screenStreamRef.current = displayStream;

      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(screenTrack);
      } else {
        pc.addTrack(screenTrack, displayStream);
        await renegotiate('video');
      }

      screenTrack.onended = () => {
        void stopScreenShare();
      };

      const preview = new MediaStream([...stream.getAudioTracks(), screenTrack]);
      setLocalStream(preview);
      updateCallState((prev) =>
        prev ? { ...prev, callType: 'video', screenSharing: true } : null
      );
      emitMediaState({
        audioEnabled: current.audioEnabled,
        videoEnabled: current.videoEnabled,
        screenSharing: true,
      });
    } catch {
      // User cancelled screen picker
    }
  }, [emitMediaState, renegotiate, stopScreenShare, updateCallState]);

  const toggleMinimized = useCallback(() => {
    updateCallState((prev) => (prev ? { ...prev, minimized: !prev.minimized } : null));
  }, [updateCallState]);

  useEffect(() => {
    if (!call || (call.status !== 'connected' && call.status !== 'connecting')) {
      setElapsedSeconds(0);
      return;
    }
    const base = call.connectedAt || Date.now();
    const interval = window.setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [call?.status, call?.connectedAt]);

  useEffect(() => {
    if (!socket) return;

    const onIncoming = (payload: {
      callId: string;
      conversationId: string;
      callType: CallType;
      sdpOffer: RTCSessionDescriptionInit;
      caller: User;
    }) => {
      if (callRef.current) {
        socket.emit('call:decline', { callId: payload.callId, callerId: payload.caller._id });
        return;
      }
      pendingOfferRef.current = payload.sdpOffer;
      updateCallState({
        callId: payload.callId,
        conversationId: payload.conversationId,
        peer: payload.caller,
        callType: payload.callType,
        direction: 'incoming',
        status: 'incoming',
        startedAt: Date.now(),
        minimized: false,
        audioEnabled: true,
        videoEnabled: payload.callType === 'video',
        screenSharing: false,
        remoteAudioEnabled: true,
        remoteVideoEnabled: payload.callType === 'video',
        remoteScreenSharing: false,
      });
      stopToneRef.current = startRingtone('incoming');
      socket.emit('call:ringing', { callId: payload.callId, callerId: payload.caller._id });
    };

    const onRinging = (payload: { callId: string }) => {
      updateCallState((prev) =>
        prev && prev.callId === payload.callId && prev.status === 'calling'
          ? { ...prev, status: 'ringing' }
          : prev
      );
    };

    const onAccepted = async (payload: { callId: string; sdpAnswer: RTCSessionDescriptionInit }) => {
      const current = callRef.current;
      const pc = pcRef.current;
      if (!current || current.callId !== payload.callId || !pc) return;
      if (stopToneRef.current) {
        stopToneRef.current();
        stopToneRef.current = null;
      }
      if (ringTimeoutRef.current) {
        window.clearTimeout(ringTimeoutRef.current);
        ringTimeoutRef.current = null;
      }
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdpAnswer));
        await flushIceQueue(pc, payload.callId);
        updateCallState((prev) =>
          prev ? { ...prev, status: 'connecting', connectedAt: Date.now() } : null
        );
      } catch {
        toast.error('Failed to connect call');
        cleanupCall();
      }
    };

    const onDeclined = (payload: { callId: string }) => {
      if (callRef.current?.callId !== payload.callId) return;
      toast.info(`${callRef.current.peer.fullName} declined the call`);
      cleanupCall();
    };

    const onCancelled = (payload: { callId: string }) => {
      pendingIceByCallIdRef.current.delete(payload.callId);
      if (callRef.current?.callId !== payload.callId) return;
      toast.info('Call cancelled');
      cleanupCall();
    };

    const onEnded = (payload: { callId: string }) => {
      pendingIceByCallIdRef.current.delete(payload.callId);
      if (callRef.current?.callId !== payload.callId) return;
      toast.info('Call ended');
      cleanupCall();
    };

    const onIceCandidate = async (payload: { callId: string; candidate: RTCIceCandidateInit }) => {
      const pc = pcRef.current;
      const current = callRef.current;
      if (!pc || !current || current.callId !== payload.callId || !pc.remoteDescription) {
        const list = pendingIceByCallIdRef.current.get(payload.callId) || [];
        list.push(payload.candidate);
        pendingIceByCallIdRef.current.set(payload.callId, list);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // Ignore stale ICE candidate
      }
    };

    const onMediaState = (payload: {
      callId: string;
      audioEnabled: boolean;
      videoEnabled: boolean;
      screenSharing: boolean;
    }) => {
      updateCallState((prev) =>
        prev && prev.callId === payload.callId
          ? {
              ...prev,
              remoteAudioEnabled: payload.audioEnabled,
              remoteVideoEnabled: payload.videoEnabled,
              remoteScreenSharing: payload.screenSharing,
            }
          : prev
      );
    };

    const onRenegotiate = async (payload: {
      callId: string;
      fromUserId: string;
      sdpOffer: RTCSessionDescriptionInit;
      callType?: CallType;
    }) => {
      const current = callRef.current;
      const pc = pcRef.current;
      if (!current || current.callId !== payload.callId || !pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdpOffer));
        await flushIceQueue(pc, payload.callId);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (payload.callType) {
          updateCallState((prev) => (prev ? { ...prev, callType: payload.callType! } : null));
        }
        socket.emit('call:renegotiate-answer', {
          callId: payload.callId,
          targetUserId: payload.fromUserId,
          sdpAnswer: answer,
        });
      } catch {
        // Ignore renegotiation errors
      }
    };

    const onRenegotiateAnswer = async (payload: {
      callId: string;
      sdpAnswer: RTCSessionDescriptionInit;
    }) => {
      const current = callRef.current;
      const pc = pcRef.current;
      if (!current || current.callId !== payload.callId || !pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdpAnswer));
        await flushIceQueue(pc, payload.callId);
      } catch {
        // Ignore
      }
    };

    socket.on('call:incoming', onIncoming);
    socket.on('call:ringing', onRinging);
    socket.on('call:accepted', onAccepted);
    socket.on('call:declined', onDeclined);
    socket.on('call:cancelled', onCancelled);
    socket.on('call:ended', onEnded);
    socket.on('call:ice-candidate', onIceCandidate);
    socket.on('call:media-state', onMediaState);
    socket.on('call:renegotiate', onRenegotiate);
    socket.on('call:renegotiate-answer', onRenegotiateAnswer);

    return () => {
      socket.off('call:incoming', onIncoming);
      socket.off('call:ringing', onRinging);
      socket.off('call:accepted', onAccepted);
      socket.off('call:declined', onDeclined);
      socket.off('call:cancelled', onCancelled);
      socket.off('call:ended', onEnded);
      socket.off('call:ice-candidate', onIceCandidate);
      socket.off('call:media-state', onMediaState);
      socket.off('call:renegotiate', onRenegotiate);
      socket.off('call:renegotiate-answer', onRenegotiateAnswer);
    };
  }, [cleanupCall, flushIceQueue, socket, updateCallState]);

  const value = useMemo<CallContextValue>(
    () => ({
      call,
      localStream,
      remoteStream,
      elapsedSeconds,
      startCall,
      acceptCall,
      declineCall,
      endCall,
      toggleMute,
      toggleVideo,
      toggleScreenShare,
      toggleMinimized,
    }),
    [
      call,
      localStream,
      remoteStream,
      elapsedSeconds,
      startCall,
      acceptCall,
      declineCall,
      endCall,
      toggleMute,
      toggleVideo,
      toggleScreenShare,
      toggleMinimized,
    ]
  );

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
};

export function useCall() {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error('useCall must be used inside CallProvider');
  return ctx;
}

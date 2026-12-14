import React, { useEffect, useRef } from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
} from 'lucide-react';
import { useCall } from '@/context/CallContext';
import { UserAvatar } from '@/components/UserAvatar';
import { Button } from '@/components/ui/button';

function formatCallDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const CallOverlay: React.FC = () => {
  const {
    call,
    localStream,
    remoteStream,
    elapsedSeconds,
    acceptCall,
    declineCall,
    endCall,
    toggleMute,
    toggleVideo,
    toggleScreenShare,
    toggleMinimized,
  } = useCall();

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = localVideoRef.current;
    if (el) {
      el.srcObject = localStream || null;
      if (localStream) {
        void el.play().catch(() => undefined);
      }
    }
  }, [localStream, call?.minimized, call?.videoEnabled, call?.screenSharing]);

  useEffect(() => {
    const vidEl = remoteVideoRef.current;
    if (vidEl) {
      vidEl.srcObject = remoteStream || null;
      if (remoteStream) {
        void vidEl.play().catch(() => undefined);
      }
    }
    const audEl = remoteAudioRef.current;
    if (audEl) {
      if (remoteStream) {
        const audioTracks = remoteStream.getAudioTracks();
        audEl.srcObject = audioTracks.length > 0 ? new MediaStream(audioTracks) : null;
        audEl.volume = 1;
        if (audioTracks.length > 0) {
          void audEl.play().catch(() => undefined);
        }
      } else {
        audEl.srcObject = null;
      }
    }
  }, [remoteStream, call?.minimized, call?.remoteVideoEnabled, call?.remoteScreenSharing]);

  if (!call) return null;

  const hasRemoteVideo =
    Boolean(remoteStream?.getVideoTracks().some((t) => t.readyState === 'live')) &&
    (call.remoteVideoEnabled || call.remoteScreenSharing);
  const hasLocalVideo =
    Boolean(localStream?.getVideoTracks().some((t) => t.readyState === 'live')) &&
    (call.videoEnabled || call.screenSharing);

  const statusText =
    call.status === 'incoming'
      ? `Incoming ${call.callType} call...`
      : call.status === 'calling'
        ? 'Calling...'
        : call.status === 'ringing'
          ? 'Ringing...'
          : call.status === 'connecting'
            ? 'Connecting...'
            : formatCallDuration(elapsedSeconds);

  // Always keep hidden audio element mounted so remote voice plays even when minimized or video is off
  const remoteAudioEl = <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />;

  if (call.minimized) {
    return (
      <>
        {remoteAudioEl}
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-2xl border border-white/15 bg-slate-900/95 px-4 py-3 text-white shadow-2xl backdrop-blur-md">
          <UserAvatar
            name={call.peer.fullName}
            src={call.peer.profilePicture}
            size="sm"
            isOnline
          />
          <div className="min-w-0 pr-2">
            <p className="max-w-[140px] truncate text-sm font-semibold">{call.peer.fullName}</p>
            <p className="text-xs text-sky-300">{statusText}</p>
          </div>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={toggleMute}
            className="h-9 w-9 rounded-full bg-white/10 text-white hover:bg-white/20"
            title={call.audioEnabled ? 'Mute' : 'Unmute'}
          >
            {call.audioEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4 text-rose-400" />}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={toggleMinimized}
            className="h-9 w-9 rounded-full bg-white/10 text-white hover:bg-white/20"
            title="Expand call"
          >
            <Maximize2 className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            onClick={endCall}
            className="h-9 w-9 rounded-full bg-rose-600 text-white hover:bg-rose-700"
            title="End call"
          >
            <PhoneOff className="h-4 w-4" />
          </Button>
        </div>
      </>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-md">
      {remoteAudioEl}
      <div className="relative flex h-full max-h-[680px] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-b from-slate-900 via-[#0E1621] to-slate-950 text-white shadow-2xl">
        {/* Top Bar */}
        <div className="relative z-10 flex items-center justify-between px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-sky-300">
              {call.callType === 'video' ? (
                <Video className="h-3.5 w-3.5" />
              ) : (
                <Phone className="h-3.5 w-3.5" />
              )}
              Msg One {call.callType === 'video' ? 'Video Call' : 'Voice Call'}
            </span>
            {!call.remoteAudioEnabled && call.status === 'connected' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-1 text-xs text-rose-300">
                <MicOff className="h-3 w-3" /> Muted
              </span>
            )}
          </div>
          {call.status !== 'incoming' && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={toggleMinimized}
              className="rounded-full text-white/80 hover:bg-white/10 hover:text-white"
              title="Minimize to corner"
            >
              <Minimize2 className="h-5 w-5" />
            </Button>
          )}
        </div>

        {/* Center Video / Avatar Stage */}
        <div className="relative flex flex-1 items-center justify-center overflow-hidden px-6">
          {hasRemoteVideo ? (
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full rounded-2xl bg-black object-contain"
            />
          ) : (
            <div className="flex flex-col items-center text-center">
              <div className="relative mb-5">
                {(call.status === 'calling' ||
                  call.status === 'ringing' ||
                  call.status === 'incoming') && (
                  <span className="absolute -inset-3 animate-ping rounded-full bg-[#3390EC]/30" />
                )}
                <UserAvatar
                  name={call.peer.fullName}
                  src={call.peer.profilePicture}
                  size="xl"
                  className="h-28 w-28 ring-4 ring-[#3390EC]/40"
                />
              </div>
              <h2 className="text-2xl font-bold tracking-tight">{call.peer.fullName}</h2>
              <p className="mt-1 text-sm text-sky-300">{statusText}</p>
            </div>
          )}

          {/* Remote overlay badge when video is active */}
          {hasRemoteVideo && (
            <div className="absolute left-8 top-4 rounded-xl bg-black/50 px-3 py-1.5 backdrop-blur-sm">
              <p className="text-sm font-semibold">{call.peer.fullName}</p>
              <p className="text-xs text-sky-300">{statusText}</p>
            </div>
          )}

          {/* Local PiP video */}
          {hasLocalVideo && (
            <div className="absolute bottom-4 right-6 overflow-hidden rounded-2xl border-2 border-white/20 bg-black shadow-xl">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="h-32 w-44 object-cover sm:h-36 sm:w-52"
              />
            </div>
          )}
        </div>

        {/* Bottom Controls */}
        <div className="relative z-10 flex items-center justify-center gap-4 px-6 py-6">
          {call.status === 'incoming' ? (
            <>
              <Button
                type="button"
                onClick={declineCall}
                className="h-14 gap-2 rounded-full bg-rose-600 px-6 text-white hover:bg-rose-700"
              >
                <PhoneOff className="h-5 w-5" />
                Decline
              </Button>
              <Button
                type="button"
                onClick={() => void acceptCall()}
                className="h-14 gap-2 rounded-full bg-emerald-600 px-6 text-white hover:bg-emerald-700"
              >
                {call.callType === 'video' ? (
                  <Video className="h-5 w-5" />
                ) : (
                  <Phone className="h-5 w-5" />
                )}
                Accept
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                size="icon"
                onClick={toggleMute}
                className={`h-12 w-12 rounded-full ${
                  call.audioEnabled
                    ? 'bg-white/15 text-white hover:bg-white/25'
                    : 'bg-white text-slate-900 hover:bg-white/90'
                }`}
                title={call.audioEnabled ? 'Mute mic' : 'Unmute mic'}
              >
                {call.audioEnabled ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
              </Button>

              <Button
                type="button"
                size="icon"
                onClick={() => void toggleVideo()}
                className={`h-12 w-12 rounded-full ${
                  call.videoEnabled
                    ? 'bg-white/15 text-white hover:bg-white/25'
                    : 'bg-white text-slate-900 hover:bg-white/90'
                }`}
                title={call.videoEnabled ? 'Turn off camera' : 'Turn on camera'}
              >
                {call.videoEnabled ? (
                  <Video className="h-5 w-5" />
                ) : (
                  <VideoOff className="h-5 w-5" />
                )}
              </Button>

              <Button
                type="button"
                size="icon"
                onClick={() => void toggleScreenShare()}
                className={`h-12 w-12 rounded-full ${
                  call.screenSharing
                    ? 'bg-[#3390EC] text-white hover:bg-[#287FD4]'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
                title={call.screenSharing ? 'Stop sharing screen' : 'Share screen'}
              >
                {call.screenSharing ? (
                  <MonitorOff className="h-5 w-5" />
                ) : (
                  <Monitor className="h-5 w-5" />
                )}
              </Button>

              <Button
                type="button"
                size="icon"
                onClick={endCall}
                className="h-12 w-14 rounded-full bg-rose-600 text-white hover:bg-rose-700"
                title="End call"
              >
                <PhoneOff className="h-5 w-5" />
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

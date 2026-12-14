import assert from 'assert';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { AddressInfo } from 'net';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as ioClient, Socket } from 'socket.io-client';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { createApp } from '../app';
import { socketManager } from '../sockets/socketManager';
import { seedDatabase } from './seed';

async function runVerification() {
  let mongod: MongoMemoryServer | null = null;
  let httpServer: http.Server | null = null;
  const sockets: Socket[] = [];

  try {
    console.log('[Verify] Starting in-memory MongoDB...');
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    await connectDatabase(uri);

    console.log('[Verify] Running database seed...');
    await seedDatabase();

    const app = createApp();
    httpServer = http.createServer(app);
    socketManager.init(httpServer);

    await new Promise<void>((resolve) => {
      httpServer!.listen(0, '127.0.0.1', () => resolve());
    });

    const port = (httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    console.log(`[Verify] Test server listening on ${baseUrl}`);

    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);

    // 2. Register new user (first verify invalid phone & email rejection)
    const badPhoneForm = new FormData();
    badPhoneForm.append('fullName', 'Bad Phone');
    badPhoneForm.append('username', 'bad_phone_test');
    badPhoneForm.append('email', 'badphone@example.com');
    badPhoneForm.append('phoneNumber', '12345');
    badPhoneForm.append('password', 'SecretPass123!');
    const badPhoneRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      body: badPhoneForm,
    });
    assert.strictEqual(badPhoneRes.status, 400);

    const badEmailForm = new FormData();
    badEmailForm.append('fullName', 'Bad Email');
    badEmailForm.append('username', 'bad_email_test');
    badEmailForm.append('email', 'not-an-email@domain');
    badEmailForm.append('phoneNumber', '5559990000');
    badEmailForm.append('password', 'SecretPass123!');
    const badEmailRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      body: badEmailForm,
    });
    assert.strictEqual(badEmailRes.status, 400);

    const regForm = new FormData();
    regForm.append('fullName', 'Frank Tester');
    regForm.append('username', 'frank_test');
    regForm.append('email', 'frank@example.com');
    regForm.append('phoneNumber', '5559990000');
    regForm.append('password', 'SecretPass123!');

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      body: regForm,
    });
    const regJson = (await regRes.json()) as { success: boolean; token: string; user: { _id: string } };
    assert.strictEqual(regRes.status, 201);
    assert.ok(regJson.token);
    const frankToken = regJson.token;

    // 3. Login seeded user (alice by username, bob by email)
    const aliceLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'alice', password: 'Password123!' }),
    });
    const aliceLogin = (await aliceLoginRes.json()) as {
      token: string;
      user: { _id: string; username: string };
    };
    assert.strictEqual(aliceLoginRes.status, 200);
    const aliceToken = aliceLogin.token;

    const bobLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'bob@example.com', password: 'Password123!' }),
    });
    const bobLogin = (await bobLoginRes.json()) as {
      token: string;
      user: { _id: string; username: string };
    };
    assert.strictEqual(bobLoginRes.status, 200);
    const bobToken = bobLogin.token;

    // 4. Search users
    const searchUsersRes = await fetch(`${baseUrl}/api/users/search?q=frank`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    const searchUsersJson = (await searchUsersRes.json()) as { users: Array<{ username: string }> };
    assert.strictEqual(searchUsersJson.users.length, 1);
    assert.strictEqual(searchUsersJson.users[0].username, 'frank_test');

    // 5. Create private conversation Alice <-> Frank
    const privConvRes = await fetch(`${baseUrl}/api/conversations/private`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ recipientId: regJson.user._id }),
    });
    const privConvJson = (await privConvRes.json()) as { conversation: { _id: string } };
    assert.strictEqual(privConvRes.status, 201);
    const privConvId = privConvJson.conversation._id;

    // 6. Connect Socket.IO for Alice and Frank
    const aliceSocket = ioClient(baseUrl, { auth: { token: aliceToken } });
    const frankSocket = ioClient(baseUrl, { auth: { token: frankToken } });
    sockets.push(aliceSocket, frankSocket);

    await Promise.all([
      new Promise<void>((resolve) => aliceSocket.on('connect', () => resolve())),
      new Promise<void>((resolve) => frankSocket.on('connect', () => resolve())),
    ]);

    frankSocket.emit('conversation:join', privConvId);
    aliceSocket.emit('conversation:join', privConvId);

    // 7. Send real-time message from Alice and confirm Frank receives it
    const receivedByFrank = new Promise<{ _id: string; content: string }>((resolve) => {
      frankSocket.on('message:new', (msg: { _id: string; content: string; conversationId: string }) => {
        if (msg.conversationId === privConvId) {
          resolve(msg);
        }
      });
    });

    const sendRes = await fetch(`${baseUrl}/api/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        conversationId: privConvId,
        messageType: 'text',
        content: 'Hello Frank via real-time Socket.IO + MongoDB!',
      }),
    });
    assert.strictEqual(sendRes.status, 201);

    const frankMsg = await receivedByFrank;
    assert.strictEqual(frankMsg.content, 'Hello Frank via real-time Socket.IO + MongoDB!');

    // 8. Edit, react, and check MongoDB persistence on refetch
    const editRes = await fetch(`${baseUrl}/api/messages/${frankMsg._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ content: 'Hello Frank (edited)!' }),
    });
    assert.strictEqual(editRes.status, 200);

    const reactRes = await fetch(`${baseUrl}/api/messages/${frankMsg._id}/react`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${frankToken}`,
      },
      body: JSON.stringify({ emoji: '🔥' }),
    });
    assert.strictEqual(reactRes.status, 200);

    const fetchMsgsRes = await fetch(`${baseUrl}/api/messages/${privConvId}`, {
      headers: { Authorization: `Bearer ${frankToken}` },
    });
    const fetchMsgsJson = (await fetchMsgsRes.json()) as {
      messages: Array<{ content: string; reactions: Array<{ emoji: string }> }>;
    };
    assert.strictEqual(fetchMsgsJson.messages.length, 1);
    assert.strictEqual(fetchMsgsJson.messages[0].content, 'Hello Frank (edited)!');
    assert.strictEqual(fetchMsgsJson.messages[0].reactions[0].emoji, '🔥');

    // 9. Group chat creation & member management
    const grpForm = new FormData();
    grpForm.append('groupName', 'QA Verification Group');
    grpForm.append('groupDescription', 'Automated group chat test');
    grpForm.append('memberIds', JSON.stringify([bobLogin.user._id, regJson.user._id]));

    const grpRes = await fetch(`${baseUrl}/api/conversations/group`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: grpForm,
    });
    const grpJson = (await grpRes.json()) as { conversation: { _id: string; participants: unknown[] } };
    assert.strictEqual(grpRes.status, 201);
    assert.strictEqual(grpJson.conversation.participants.length, 3);

    // 10. Pin, Archive, Mute, Global Search, Notifications
    const pinRes = await fetch(`${baseUrl}/api/conversations/${privConvId}/pin`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    assert.strictEqual(pinRes.status, 200);

    const globalSearchRes = await fetch(`${baseUrl}/api/search?q=edited`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    const globalSearchJson = (await globalSearchRes.json()) as { messages: unknown[] };
    assert.ok(globalSearchJson.messages.length >= 1);

    const notifRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${frankToken}` },
    });
    const notifJson = (await notifRes.json()) as { notifications: unknown[] };
    assert.ok(notifJson.notifications.length >= 1);

    // 11. Forgot & reset password
    const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'frank@example.com' }),
    });
    const forgotJson = (await forgotRes.json()) as { devResetToken?: string };
    assert.ok(forgotJson.devResetToken);

    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: forgotJson.devResetToken,
        newPassword: 'NewPassword456!',
      }),
    });
    assert.strictEqual(resetRes.status, 200);

    // Confirm Bob token still valid for profile update
    const profileRes = await fetch(`${baseUrl}/api/users/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ bio: 'Updated bio from integration test' }),
    });
    assert.strictEqual(profileRes.status, 200);

    // 12. Saved Messages
    const savedRes = await fetch(`${baseUrl}/api/conversations/saved`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    assert.strictEqual(savedRes.status, 200);
    const savedJson = (await savedRes.json()) as { conversation: { _id: string; type: string } };
    assert.strictEqual(savedJson.conversation.type, 'saved');

    // 13. Polls + Voting + Pin Message + Clear History
    const pollRes = await fetch(`${baseUrl}/api/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        conversationId: privConvJson.conversation._id,
        messageType: 'poll',
        poll: {
          question: 'Best launch time?',
          options: ['Morning', 'Evening'],
          allowsMultipleAnswers: false,
        },
      }),
    });
    assert.strictEqual(pollRes.status, 201);
    const pollJson = (await pollRes.json()) as {
      message: { _id: string; poll: { options: Array<{ votes: string[] }> } };
    };

    const voteRes = await fetch(`${baseUrl}/api/messages/${pollJson.message._id}/vote`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ optionIndexes: [1] }),
    });
    assert.strictEqual(voteRes.status, 200);
    const voteJson = (await voteRes.json()) as {
      message: { poll: { options: Array<{ votes: string[] }> } };
    };
    assert.strictEqual(voteJson.message.poll.options[1].votes.length, 1);

    const pinMsgRes = await fetch(
      `${baseUrl}/api/conversations/${privConvJson.conversation._id}/pin-message`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({ messageId: pollJson.message._id }),
      }
    );
    assert.strictEqual(pinMsgRes.status, 200);
    const pinMsgJson = (await pinMsgRes.json()) as {
      conversation: { pinnedMessage?: { _id: string } };
    };
    assert.strictEqual(pinMsgJson.conversation.pinnedMessage?._id, pollJson.message._id);

    // 14. WebRTC Call Signaling + CallLog API
    const callId = 'verify-call-1';
    const incomingPromise = new Promise<{ callId: string; callType: string }>((resolve) => {
      frankSocket.once('call:incoming', (data) => resolve(data));
    });
    const acceptedPromise = new Promise<{ callId: string }>((resolve) => {
      aliceSocket.once('call:accepted', (data) => resolve(data));
    });
    const endedPromise = new Promise<{ callId: string }>((resolve) => {
      frankSocket.once('call:ended', (data) => resolve(data));
    });

    await new Promise<void>((resolve, reject) => {
      aliceSocket.emit(
        'call:initiate',
        {
          callId,
          conversationId: privConvJson.conversation._id,
          calleeId: regJson.user._id,
          callType: 'video',
          sdpOffer: { type: 'offer', sdp: 'v=0' },
        },
        (res: { ok: boolean; error?: string }) => (res.ok ? resolve() : reject(new Error(res.error)))
      );
    });

    const incoming = await incomingPromise;
    assert.strictEqual(incoming.callId, callId);
    assert.strictEqual(incoming.callType, 'video');

    frankSocket.emit('call:accept', {
      callId,
      callerId: aliceLogin.user._id,
      sdpAnswer: { type: 'answer', sdp: 'v=0' },
    });
    const accepted = await acceptedPromise;
    assert.strictEqual(accepted.callId, callId);

    aliceSocket.emit('call:end', { callId, durationSeconds: 12 });
    const ended = await endedPromise;
    assert.strictEqual(ended.callId, callId);

    // Wait briefly for CallLog persistence
    await new Promise((r) => setTimeout(r, 150));
    const callsRes = await fetch(`${baseUrl}/api/calls`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    assert.strictEqual(callsRes.status, 200);
    const callsJson = (await callsRes.json()) as { calls: Array<{ _id: string; callId: string }> };
    assert.ok(callsJson.calls.some((c) => c.callId === callId));

    const clearRes = await fetch(
      `${baseUrl}/api/conversations/${savedJson.conversation._id}/messages`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${aliceToken}` },
      }
    );
    assert.strictEqual(clearRes.status, 200);

    // 15. Avatar upload + user:updated broadcast + MongoDB upload fallback
    const avatarUpdatedPromise = new Promise<{ userId: string; profilePicture: string }>(
      (resolve) => {
        aliceSocket.once('user:updated', (data) => resolve(data));
      }
    );
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    const avatarForm = new FormData();
    avatarForm.append('avatar', new Blob([pngBytes], { type: 'image/png' }), 'dp.png');
    const avatarRes = await fetch(`${baseUrl}/api/users/avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${frankToken}` },
      body: avatarForm,
    });
    assert.strictEqual(avatarRes.status, 200);
    const avatarJson = (await avatarRes.json()) as { profilePicture: string };
    assert.ok(avatarJson.profilePicture.startsWith('/uploads/avatars/'));

    const updatedEvt = await avatarUpdatedPromise;
    assert.strictEqual(updatedEvt.userId, regJson.user._id);
    assert.strictEqual(updatedEvt.profilePicture, avatarJson.profilePicture);

    // Remove disk copy to verify MongoDB StoredFile fallback serves the avatar
    const diskAvatarPath = path.resolve(
      __dirname,
      '../../uploads',
      avatarJson.profilePicture.replace(/^\/uploads\//, '')
    );
    if (fs.existsSync(diskAvatarPath)) {
      fs.unlinkSync(diskAvatarPath);
    }
    const fetchAvatarRes = await fetch(`${baseUrl}${avatarJson.profilePicture}`);
    assert.strictEqual(fetchAvatarRes.status, 200);

    console.log('[Verify] ALL END-TO-END TESTS PASSED!');
  } finally {
    for (const s of sockets) {
      s.disconnect();
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    await disconnectDatabase();
    if (mongod) {
      await mongod.stop();
    }
  }
}

runVerification()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[Verify] FAILED:', err);
    process.exit(1);
  });

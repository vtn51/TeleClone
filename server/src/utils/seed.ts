import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { User } from '../models/User';
import { Conversation } from '../models/Conversation';
import { Message } from '../models/Message';
import { Notification } from '../models/Notification';

export async function seedDatabase(): Promise<void> {
  console.log('[Seed] Clearing existing collections...');
  await Promise.all([
    Notification.deleteMany({}),
    Message.deleteMany({}),
    Conversation.deleteMany({}),
    User.deleteMany({}),
  ]);

  const passwordHash = await bcrypt.hash('Password123!', 12);
  const now = Date.now();

  const users = await User.insertMany([
    {
      fullName: 'Alice Mercer',
      username: 'alice',
      email: 'alice@example.com',
      phoneNumber: '5550101001',
      passwordHash,
      bio: 'Product Designer • Building clean communication tools',
      isOnline: true,
      lastSeen: new Date(now),
    },
    {
      fullName: 'Bob Vance',
      username: 'bob',
      email: 'bob@example.com',
      phoneNumber: '5550101002',
      passwordHash,
      bio: 'Full-stack TypeScript engineer & coffee enthusiast',
      isOnline: false,
      lastSeen: new Date(now - 1000 * 60 * 18),
    },
    {
      fullName: 'Clara Chen',
      username: 'clara',
      email: 'clara@example.com',
      phoneNumber: '5550101003',
      passwordHash,
      bio: 'Systems Architect | Distributed systems & real-time apps',
      isOnline: true,
      lastSeen: new Date(now),
    },
    {
      fullName: 'David Park',
      username: 'david',
      email: 'david@example.com',
      phoneNumber: '5550101004',
      passwordHash,
      bio: 'Mobile & UX specialist',
      isOnline: false,
      lastSeen: new Date(now - 1000 * 60 * 120),
    },
    {
      fullName: 'Elena Rostova',
      username: 'elena',
      email: 'elena@example.com',
      phoneNumber: '5550101005',
      passwordHash,
      bio: 'DevOps & Cloud Infrastructure',
      isOnline: false,
      lastSeen: new Date(now - 1000 * 60 * 60 * 5),
    },
  ]);

  const [alice, bob, clara, david, elena] = users;

  // Add contacts
  await User.findByIdAndUpdate(alice._id, {
    contacts: [bob._id, clara._id, david._id],
  });
  await User.findByIdAndUpdate(bob._id, {
    contacts: [alice._id, clara._id, elena._id],
  });

  // Private conversation: Alice <-> Bob
  const convAliceBob = await Conversation.create({
    type: 'private',
    participants: [alice._id, bob._id],
    createdBy: alice._id,
    pinnedBy: [alice._id],
    lastMessageAt: new Date(now - 1000 * 60 * 5),
  });

  const m1 = await Message.create({
    conversationId: convAliceBob._id,
    senderId: alice._id,
    messageType: 'text',
    content: 'Hey Bob! Did you finish reviewing the new chat layout?',
    status: 'read',
    deliveredTo: [bob._id],
    readBy: [alice._id, bob._id],
    createdAt: new Date(now - 1000 * 60 * 40),
  });

  const m2 = await Message.create({
    conversationId: convAliceBob._id,
    senderId: bob._id,
    messageType: 'text',
    content: 'Just wrapped it up! The responsive breakpoints and dark theme look super crisp.',
    replyTo: m1._id,
    status: 'read',
    deliveredTo: [alice._id],
    readBy: [bob._id, alice._id],
    reactions: [{ emoji: '🔥', userIds: [alice._id] }],
    createdAt: new Date(now - 1000 * 60 * 25),
  });

  const m3 = await Message.create({
    conversationId: convAliceBob._id,
    senderId: alice._id,
    messageType: 'text',
    content: 'Awesome! Let us sync with Clara in the Product Engineering group.',
    status: 'delivered',
    deliveredTo: [bob._id],
    readBy: [alice._id],
    createdAt: new Date(now - 1000 * 60 * 5),
  });

  convAliceBob.lastMessage = m3._id;
  convAliceBob.unreadCounts.set(bob._id.toString(), 1);
  await convAliceBob.save();

  // Private conversation: Alice <-> Clara
  const convAliceClara = await Conversation.create({
    type: 'private',
    participants: [alice._id, clara._id],
    createdBy: clara._id,
    lastMessageAt: new Date(now - 1000 * 60 * 90),
  });

  const m4 = await Message.create({
    conversationId: convAliceClara._id,
    senderId: clara._id,
    messageType: 'text',
    content: 'MongoDB indexes and Socket.IO presence events are live on staging.',
    status: 'read',
    deliveredTo: [alice._id],
    readBy: [clara._id, alice._id],
    createdAt: new Date(now - 1000 * 60 * 90),
  });

  convAliceClara.lastMessage = m4._id;
  await convAliceClara.save();

  // Group conversation: Product Engineering
  const groupEng = await Conversation.create({
    type: 'group',
    participants: [alice._id, bob._id, clara._id, david._id, elena._id],
    admins: [alice._id, clara._id],
    createdBy: alice._id,
    groupName: 'Product Engineering',
    groupDescription: 'Core architecture, UI/UX design reviews, and release coordination.',
    lastMessageAt: new Date(now - 1000 * 60 * 2),
  });

  const g1 = await Message.create({
    conversationId: groupEng._id,
    senderId: clara._id,
    messageType: 'text',
    content: 'Welcome everyone to the Product Engineering channel! 🚀',
    status: 'read',
    deliveredTo: [alice._id, bob._id, david._id, elena._id],
    readBy: [clara._id, alice._id, bob._id],
    reactions: [
      { emoji: '👍', userIds: [alice._id, bob._id] },
      { emoji: '🎉', userIds: [david._id] },
    ],
    createdAt: new Date(now - 1000 * 60 * 180),
  });

  const g2 = await Message.create({
    conversationId: groupEng._id,
    senderId: david._id,
    messageType: 'text',
    content: 'Tested mobile Safari and Chrome at 320px and 390px—zero horizontal overflow!',
    replyTo: g1._id,
    status: 'delivered',
    deliveredTo: [alice._id, clara._id],
    readBy: [david._id, alice._id],
    createdAt: new Date(now - 1000 * 60 * 2),
  });

  groupEng.lastMessage = g2._id;
  groupEng.unreadCounts.set(bob._id.toString(), 1);
  groupEng.unreadCounts.set(clara._id.toString(), 1);
  await groupEng.save();

  await Notification.insertMany([
    {
      userId: alice._id,
      type: 'message',
      conversationId: groupEng._id,
      senderId: david._id,
      message: 'david: Tested mobile Safari and Chrome at 320px and 390px!',
      isRead: false,
    },
    {
      userId: bob._id,
      type: 'message',
      conversationId: convAliceBob._id,
      senderId: alice._id,
      message: 'alice: Awesome! Let us sync with Clara in the Product Engineering group.',
      isRead: false,
    },
  ]);

  console.log('[Seed] Seeded 5 users, 3 conversations, 6 messages, and 2 notifications.');
  console.log('[Seed] Sample accounts (password for all: Password123!):');
  console.log('  - alice@example.com (username: alice)');
  console.log('  - bob@example.com (username: bob)');
  console.log('  - clara@example.com (username: clara)');
}

if (require.main === module) {
  connectDatabase()
    .then(() => seedDatabase())
    .then(() => disconnectDatabase())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed] Failed:', err);
      process.exit(1);
    });
}

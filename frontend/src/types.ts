/** Shapes of the data the API sends. Keep in sync with backend/utils/sanitize.js and chatController.js */

export type Relation = "connected" | "sent" | "received" | "none";

/** The logged-in user's own profile. */
export interface SelfUser {
  _id: string;
  username: string;
  email: string | null;
  phone: string | null;
  about: string;
  avatarVersion: number;
  authProvider: "local" | "google";
  isVerified: boolean;
  isOnline: boolean;
  lastSeen: string;
  createdAt: string;
}

/** Another user, as shown in lists / chat header. */
export interface ListUser {
  _id: string;
  username: string;
  email: string | null;
  phone: string | null;
  about: string;
  avatarVersion: number;
  isOnline: boolean;
  lastSeen: string;
  joinedAt: string | null;
  status: Relation;
  // only on "connected accounts" rows
  unreadCount?: number;
  lastMessage?: string | null;
  lastMessageAt?: string | null;
  lastMessageFromMe?: boolean;
}

export interface BlockedUser {
  _id: string;
  username: string;
  avatarVersion: number;
}

/** Anything that can be drawn as an avatar. */
export interface AvatarUser {
  _id?: string;
  username?: string;
  avatarVersion?: number;
  isOnline?: boolean;
}

export interface Reaction {
  userId: string;
  emoji: string;
}

export interface ReplyPreview {
  _id: string;
  sender: string;
  content: string;
  deleted: boolean;
}

/** A photo / file attached to a message (stored in Cloudinary, URL kept in MongoDB). */
export interface Attachment {
  url: string;
  kind: "image" | "file";
  name: string;
  mimeType: string;
  bytes: number;
  width: number | null;
  height: number | null;
}

/** A file that is already uploaded to Cloudinary and only waits to be attached to a message. */
export interface UploadedAsset {
  publicId: string;
  resourceType: "image" | "raw";
  name: string;
  mimeType: string;
}

export interface ChatMessage {
  _id: string;
  sender: string;
  receiver: string;
  content: string;
  attachment?: Attachment | null;
  deleted: boolean;
  edited: boolean;
  editableUntil: string;
  delivered: boolean;
  read: boolean;
  createdAt: string;
  replyTo: ReplyPreview | null;
  reactions: Reaction[];
  // client-only state for messages that are still being sent
  pending?: boolean;
  failed?: boolean;
  upload?: UploadedAsset; // kept so "tap to retry" can re-send the same uploaded file
}

export interface SessionPayload {
  accessToken: string;
  user: SelfUser;
}

export interface SearchHit {
  _id: string;
  sender: string;
  createdAt: string;
  snippet: string;
}

export const REACTION_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;

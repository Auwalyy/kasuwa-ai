/** `simulator` exists only outside production, for trying the inbox without a real channel. */
export const CHANNELS = ['whatsapp', 'instagram', 'website', 'simulator'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface ConversationDto {
  id: string;
  channel: Channel;
  customer: { id: string; name: string; phone: string | null };
  status: 'open' | 'resolved';
  priority: 'normal' | 'high';
  assignee: { id: string; name: string } | null;
  tags: string[];
  unreadCount: number;
  lastMessage: { text: string; fromCustomer: boolean };
  lastMessageAt: string;
  /** `paused` means that a person is handling the conversation. */
  ai: 'active' | 'paused';
  /** Why an agent asked for a person, until someone replies. */
  handoffReason: string | null;
  /** Language of the customer's latest message, as recognised by the agent. */
  language: string | null;
  /** Until when a normal reply is allowed. `null` means that the channel has no limit. */
  replyUntil: string | null;
}

export interface MessageDto {
  id: string;
  /** `note` is visible to the team only. `event` records a change such as an assignment. */
  kind: 'inbound' | 'outbound' | 'note' | 'event';
  text: string;
  authorName: string | null;
  /** Written by an AI agent. */
  byAgent: boolean;
  /** Outbound messages only. Not every channel reports `delivered` and `read`. */
  status: 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | null;
  error: string | null;
  /** A file that the customer sent. */
  media: {
    kind: 'image' | 'document' | 'audio' | 'video' | 'sticker';
    filename: string | null;
  } | null;
  createdAt: string;
}

/** Sent over the live connection. It has no content: clients reload through the API. */
export interface ConversationChangedEvent {
  conversationId: string;
}

export interface FollowUpDto {
  id: string;
  conversationId: string;
  note: string;
  dueAt: string;
  /** `due` waits for someone to write to the customer. */
  status: 'scheduled' | 'due' | 'done' | 'cancelled';
  createdByName: string;
  byAgent: boolean;
}

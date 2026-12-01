import { db } from '@/core/db';
import { feedback } from '@/config/db/schema';
import { getUuid } from '@/shared/lib/hash';

export type Feedback = typeof feedback.$inferSelect;
export type NewFeedback = typeof feedback.$inferInsert;

export const FEEDBACK_RATINGS = [
  'very-angry',
  'disappointed',
  'neutral',
  'relieved',
  'star-struck',
] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

export async function createFeedback(input: {
  userId: string;
  content: string;
  rating?: FeedbackRating;
  page?: string;
}): Promise<Feedback> {
  const [result] = await db()
    .insert(feedback)
    .values({
      id: getUuid(),
      userId: input.userId,
      content: input.content,
      rating: input.rating ?? null,
      page: input.page ?? null,
    })
    .returning();
  return result;
}

import { cn } from '@/shared/lib/utils';

/** Centered status text for empty lists, missing records and permission notices. */
export function Empty({ message, className }: { message: string; className?: string }) {
  return (
    <section role="status" className={cn('grid min-h-[50vh] w-full place-items-center p-6 text-center', className)}>
      <p className="text-muted-foreground">{message}</p>
    </section>
  );
}

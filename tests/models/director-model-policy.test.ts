import { expect, it } from 'vitest';

import { directorDefaultModel } from '@/shared/contracts/director-model-policy';
import { ProductionStart } from '@/shared/contracts/director-production-run';

it('uses the flagship independently of catalogue order and price', () => {
  const pool = [
    { slug: 'seedream-4.0', credits: 54 },
    { slug: 'seedream-5.0-lite', credits: 54 },
    { slug: 'seedream-5.0-pro', credits: 107 },
  ];
  expect(directorDefaultModel(pool, 'image')?.slug).toBe('seedream-5.0-pro');
  expect(directorDefaultModel(pool.slice(0, 2), 'image')).toBeUndefined();
});

it('defaults new requests to flagship and balance funding, preserving explicit legacy choices', () => {
  const base = {
    requestKey: 'test-request',
    shotIds: ['s1'],
    resolution: '720p',
  };
  expect(ProductionStart.parse(base)).toMatchObject({
    imageModelSlug: 'seedream-5.0-pro',
    videoModelSlug: 'seedance-2.5',
  });
  expect(ProductionStart.parse(base).budgetLimit).toBeUndefined();
  expect(
    ProductionStart.parse({
      ...base,
      imageModelSlug: 'seedream-4.0',
      budgetLimit: 44000,
    })
  ).toMatchObject({ imageModelSlug: 'seedream-4.0', budgetLimit: 44000 });
});

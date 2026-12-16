import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import * as safeHavenService from '../src/services/safeHavenService';
import { safeHavenRouter } from '../src/routes/safeHavens';

const app = express();
app.use(express.json());
app.use(safeHavenRouter);

let server: Server;

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

function routeUrl(): string {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test server did not bind to a TCP port');
  }
  return `http://127.0.0.1:${(address as AddressInfo).port}/places/safe-havens/route`;
}

describe('POST /places/safe-havens/route', () => {
  const path = [
    { lat: 40.7128, lng: -74.006 },
    { lat: 40.7138, lng: -74.005 },
  ];

  test('forwards a global route path and radius and returns the Safe Haven contract', async () => {
    const place = {
      name: 'Central Hospital',
      type: 'hospital' as const,
      location: { lat: 40.713, lng: -74.0055 },
      distanceM: 18,
      openNow: true,
      hours: '24/7',
    };
    const findForRoute = jest
      .spyOn(safeHavenService, 'findSafeHavensForRoute')
      .mockResolvedValue([place]);

    const response = await fetch(routeUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, radiusM: 750 }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ places: [place] });
    expect(findForRoute).toHaveBeenCalledWith(path, 750);
  });

  test('rejects invalid coordinates and paths exceeding 200 points', async () => {
    const findForRoute = jest.spyOn(safeHavenService, 'findSafeHavensForRoute');
    const invalidCoordinate = await fetch(routeUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: [{ lat: 91, lng: -74 }] }),
    });
    const tooManyPoints = await fetch(routeUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: Array.from({ length: 201 }, () => path[0]) }),
    });

    expect(invalidCoordinate.status).toBe(400);
    expect(await invalidCoordinate.json()).toEqual({
      error: 'Each point in path must have valid lat and lng coordinates',
    });
    expect(tooManyPoints.status).toBe(400);
    expect(await tooManyPoints.json()).toEqual({
      error: 'path must be an array of 1 to 200 {lat, lng} coordinates',
    });
    expect(findForRoute).not.toHaveBeenCalled();
  });

  test('rejects corridor radii outside the documented bounds', async () => {
    const findForRoute = jest.spyOn(safeHavenService, 'findSafeHavensForRoute');
    const response = await fetch(routeUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, radiusM: 10_001 }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'radiusM must be between 100 and 10000 meters',
    });
    expect(findForRoute).not.toHaveBeenCalled();
  });
});

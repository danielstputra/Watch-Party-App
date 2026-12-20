import { describe, it, expect, vi, afterEach } from "vitest";
import { RoomManager } from "./room-manager.js";

describe("RoomManager", () => {
  const managers: RoomManager[] = [];

  afterEach(() => {
    while (managers.length > 0) {
      managers.pop()?.dispose();
    }
    vi.useRealTimers();
  });

  it("creates an ephemeral room and verifies PIN accurately", () => {
    const rm = new RoomManager();
    managers.push(rm);

    const created = rm.createRoom({ pin: "2468", controlMode: "host-only" });
    expect(created.hasPin).toBe(true);
    expect(created.roomId.length).toBeGreaterThanOrEqual(8);

    const joinNoPin = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Budi",
      send: () => undefined,
    });
    expect(joinNoPin.ok).toBe(false);
    if (!joinNoPin.ok) expect(joinNoPin.code).toBe("PIN_REQUIRED");

    const joinWrongPin = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Budi",
      pin: "9999",
      send: () => undefined,
    });
    expect(joinWrongPin.ok).toBe(false);
    if (!joinWrongPin.ok) expect(joinWrongPin.code).toBe("INVALID_PIN");

    const joinValid = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Budi",
      pin: "2468",
      send: () => undefined,
    });
    expect(joinValid.ok).toBe(true);
    if (joinValid.ok) {
      expect(joinValid.client.isHost).toBe(false);
    }
  });

  it("recovers host privileges with valid hostToken even when room has PIN", () => {
    const rm = new RoomManager();
    managers.push(rm);

    const created = rm.createRoom({ pin: "1234" });
    const hostJoin = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Sari",
      hostToken: created.hostToken,
      send: () => undefined,
    });
    expect(hostJoin.ok).toBe(true);
    if (hostJoin.ok) {
      expect(hostJoin.client.isHost).toBe(true);
      expect(hostJoin.issuedHostToken).toBe(created.hostToken);
    }
  });

  it("transfers host after disconnect grace period elapses", () => {
    vi.useFakeTimers();
    const rm = new RoomManager({ hostGraceMs: 60_000, emptyGraceMs: 300_000 });
    managers.push(rm);

    const created = rm.createRoom();
    const host = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Host",
      hostToken: created.hostToken,
      send: () => undefined,
    });
    const guest = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Tamu",
      send: () => undefined,
    });

    if (!host.ok || !guest.ok) throw new Error("Expected joins to succeed");
    rm.leaveRoom(created.roomId, host.client.id);

    // Before grace period, guest is not yet host
    expect(guest.client.isHost).toBe(false);

    vi.advanceTimersByTime(60_001);
    expect(guest.client.isHost).toBe(true);
  });

  it("cleans up empty rooms after grace period", () => {
    vi.useFakeTimers();
    const expired: string[] = [];
    const rm = new RoomManager({
      emptyGraceMs: 5_000,
      onRoomExpired: (id) => expired.push(id),
    });
    managers.push(rm);

    const created = rm.createRoom();
    expect(rm.getRoomCount()).toBe(1);

    vi.advanceTimersByTime(5_001);
    expect(rm.getRoomCount()).toBe(0);
    expect(expired).toEqual([created.roomId]);
  });

  it("enforces per-client rate limiting (max 5 actions/sec)", () => {
    const rm = new RoomManager();
    managers.push(rm);
    const created = rm.createRoom();
    const join = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Raka",
      hostToken: created.hostToken,
      send: () => undefined,
    });
    if (!join.ok) throw new Error("join failed");

    for (let i = 0; i < 5; i += 1) {
      expect(rm.checkRateLimit(join.client, 5)).toBe(true);
    }
    expect(rm.checkRateLimit(join.client, 5)).toBe(false);
  });

  it("ends room immediately and broadcasts ROOM_ENDED to all participants", () => {
    const rm = new RoomManager();
    managers.push(rm);
    const created = rm.createRoom();
    const guestEvents: string[] = [];

    const host = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Sari",
      hostToken: created.hostToken,
      send: () => undefined,
    });
    const guest = rm.joinRoom({
      roomId: created.roomId,
      nickname: "Budi",
      send: (msg) => guestEvents.push(msg.type),
    });

    if (!host.ok || !guest.ok) throw new Error("join failed");
    const ended = rm.endRoom(created.roomId, host.client);
    expect(ended).toBe(true);
    expect(rm.getRoomCount()).toBe(0);
    expect(guestEvents).toContain("ROOM_ENDED");
  });
});

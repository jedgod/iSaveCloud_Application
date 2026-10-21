'use client';

import {useEffect, useMemo, useState} from 'react';
import {deviceApi} from '../services/device.api';
import type {
  Device,
  RegisterDevicePayload,
  DeviceCommandPayload,
  DeviceCommand,
  DeviceAuditLog,
  DeviceHeartbeat,
  DeviceSecurityEvent,
  DeviceStorageEvent,
} from '../types/device.types';

export function useDevices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const data = await deviceApi.list();
      setDevices(data);
    } catch (err) {
      setDevices([]);
      setError(err instanceof Error ? err.message : 'Failed to load devices.');
    } finally {
      setLoading(false);
    }
  }

  async function registerDevice(payload: RegisterDevicePayload) {
    const created = await deviceApi.register(payload);
    setDevices(prev => [created, ...prev]);
  }

  async function renameDevice(deviceId: string, name: string) {
    const updated = await deviceApi.rename(deviceId, name);
    setDevices(prev => prev.map(d => (d.id === deviceId ? updated : d)));
  }

  async function removeDevice(deviceId: string) {
    await deviceApi.remove(deviceId);
    setDevices(prev => prev.filter(d => d.id !== deviceId));
  }

  async function sendCommand(deviceId: string, payload: DeviceCommandPayload) {
    await deviceApi.command(deviceId, payload);
    await refresh();
  }

  async function updateDeviceSettings(
    deviceId: string,
    payload: {
      wipeProtectionEnabled?: boolean;
      factoryResetProtectionEnabled?: boolean;
      remoteLockEnabled?: boolean;
      monitoringEnabled?: boolean;
    },
  ) {
    const updated = await deviceApi.updateSettings(deviceId, payload);
    setDevices(prev => prev.map(d => (d.id === deviceId ? updated : d)));
  }

  async function getCommands(deviceId: string): Promise<DeviceCommand[]> {
    return deviceApi.commands(deviceId);
  }

  async function getAuditLogs(deviceId: string): Promise<DeviceAuditLog[]> {
    return deviceApi.auditLogs(deviceId);
  }

  async function getHeartbeats(deviceId: string): Promise<DeviceHeartbeat[]> {
    return deviceApi.heartbeats(deviceId);
  }

  async function getSecurityEvents(deviceId: string): Promise<DeviceSecurityEvent[]> {
    return deviceApi.securityEvents(deviceId);
  }

  async function getStorageEvents(deviceId: string): Promise<DeviceStorageEvent[]> {
    return deviceApi.storageEvents(deviceId);
  }

  const stats = useMemo(() => {
    return {
      total: devices.length,
      online: devices.filter(d => d.status === 'ONLINE').length,
      locked: devices.filter(d => d.status === 'LOCKED').length,
      protected: devices.filter(d => d.wipeProtectionEnabled).length,
    };
  }, [devices]);

  useEffect(() => {
    refresh();
  }, []);

  return {
    devices,
    stats,
    loading,
    error,
    refresh,
    registerDevice,
    renameDevice,
    removeDevice,
    sendCommand,
    updateDeviceSettings,
    getCommands,
    getAuditLogs,
    getHeartbeats,
    getSecurityEvents,
    getStorageEvents,
  };
}

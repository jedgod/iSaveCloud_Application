import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  clearSessionStorage,
  loadSessionFromStorage,
  persistSessionToStorage,
} from './sessionStorage';
import {
  configureRevenueCat,
  hasProEntitlement,
  presentRevenueCatPaywall,
  purchasePlan,
  restoreRevenueCatPurchases,
} from './src/revenuecat';

type UserRole = 'admin' | 'user';

type UserRecord = {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  created_at: string;
  updated_at?: string;
};

type AuthUser = {
  id: number;
  name: string;
  email: string;
  role: UserRole;
};

type LoginPayload = {
  user: AuthUser;
  token: string;
  expiresAt: string;
};

type UsersResponse = {
  items: UserRecord[];
  pagination: {
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
};

const API_PORT = 3800;

function getApiBaseUrl(): string {
  if (Platform.OS === 'android') {
    return `http://10.0.2.2:${API_PORT}`;
  }

  if (Platform.OS === 'web') {
    const host =
      ((globalThis as {location?: {hostname?: string}}).location?.hostname ||
        'localhost');
    return `http://${host}:${API_PORT}`;
  }

  return `http://localhost:${API_PORT}`;
}

function App(): React.JSX.Element {
  const [token, setToken] = useState('');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');
  const [activeView, setActiveView] = useState<'home' | 'dashboard' | 'subscription'>('subscription');

  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');

  const [users, setUsers] = useState<UserRecord[]>([]);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(8);
  const [totalPages, setTotalPages] = useState(1);
  const [totalUsers, setTotalUsers] = useState(0);
  const [loading, setLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const [roleChangeLoadingId, setRoleChangeLoadingId] = useState<number | null>(null);
  const [proEntitlementActive, setProEntitlementActive] = useState(false);
  const [subscriptionActionLoading, setSubscriptionActionLoading] = useState(false);
  const [subscriptionMessage, setSubscriptionMessage] = useState('');

  const apiBaseUrl = useMemo(() => getApiBaseUrl(), []);
  const isWeb = Platform.OS === 'web';

  const clearSessionState = useCallback(async () => {
    await clearSessionStorage();
    setToken('');
    setAuthUser(null);
    setUsers([]);
    setPage(1);
    setSearch('');
    setAppliedSearch('');
    setEditingId(null);
  }, []);

  const restoreSession = useCallback(async () => {
    setIsRestoringSession(true);

    try {
      const session = await loadSessionFromStorage();

      if (!session?.token) {
        await clearSessionStorage();
        return;
      }

      const response = await fetch(`${apiBaseUrl}/api/auth/me`, {
        headers: {
          Authorization: `Bearer ${session.token}`,
        },
      });

      const payload = (await response.json()) as {user?: AuthUser; error?: string};

      if (!response.ok || !payload.user) {
        await clearSessionStorage();
        return;
      }

      setToken(session.token);
      setAuthUser(payload.user);
      setActiveView('subscription');
      await persistSessionToStorage({
        token: session.token,
        user: payload.user,
      });
    } catch (_error) {
      await clearSessionStorage();
    } finally {
      setIsRestoringSession(false);
    }
  }, [apiBaseUrl]);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  const loadUsers = useCallback(async () => {
    if (!token) {
      return;
    }

    setLoading(true);
    setDashboardError('');

    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });

      if (appliedSearch) {
        params.set('search', appliedSearch);
      }

      const response = await fetch(`${apiBaseUrl}/api/users?${params.toString()}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const json = (await response.json()) as UsersResponse | {error?: string};

      if (!response.ok || !('items' in json)) {
        if (response.status === 401) {
          await clearSessionState();
        }
        const message =
          'error' in json && json.error ? json.error : 'Failed to fetch users';
        throw new Error(message);
      }

      setUsers(json.items);
      setTotalPages(json.pagination.totalPages);
      setTotalUsers(json.pagination.total);
    } catch (loadError) {
      const message =
        loadError instanceof Error ? loadError.message : 'Unknown network error';
      setDashboardError(message);
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, appliedSearch, clearSessionState, page, pageSize, token]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (!token || !authUser?.id) {
      setProEntitlementActive(false);
      setSubscriptionMessage('');
      return;
    }

    let cancelled = false;
    (async () => {
      const configured = await configureRevenueCat(String(authUser.id));
      if (cancelled) return;
      setSubscriptionMessage(configured.message);

      const entitlement = await hasProEntitlement();
      if (cancelled) return;

      setProEntitlementActive(Boolean(entitlement.data?.active));
      if (entitlement.ok) {
        setSubscriptionMessage(entitlement.message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authUser?.id, token]);

  const checkProAccess = useCallback(async () => {
    setSubscriptionActionLoading(true);
    try {
      const result = await hasProEntitlement();
      setProEntitlementActive(Boolean(result.data?.active));
      setSubscriptionMessage(result.message);
    } finally {
      setSubscriptionActionLoading(false);
    }
  }, []);

  const startPlanPurchase = useCallback(async (planId: 'basic' | 'pro' | 'enterprise') => {
    setSubscriptionActionLoading(true);
    try {
      const result = await purchasePlan(planId);
      setSubscriptionMessage(result.message);
      const entitlement = await hasProEntitlement();
      setProEntitlementActive(Boolean(entitlement.data?.active));
    } finally {
      setSubscriptionActionLoading(false);
    }
  }, []);

  const openPaywall = useCallback(async () => {
    setSubscriptionActionLoading(true);
    try {
      const result = await presentRevenueCatPaywall();
      setSubscriptionMessage(result.message);
      const entitlement = await hasProEntitlement();
      setProEntitlementActive(Boolean(entitlement.data?.active));
    } finally {
      setSubscriptionActionLoading(false);
    }
  }, []);

  const restorePurchases = useCallback(async () => {
    setSubscriptionActionLoading(true);
    try {
      const result = await restoreRevenueCatPurchases();
      setSubscriptionMessage(result.message);
      const entitlement = await hasProEntitlement();
      setProEntitlementActive(Boolean(entitlement.data?.active));
    } finally {
      setSubscriptionActionLoading(false);
    }
  }, []);

  const submitAuth = useCallback(async () => {
    if (!authEmail.trim() || !authPassword.trim() || (mode === 'register' && !authName.trim())) {
      setAuthError('Please fill all required fields');
      return;
    }

    setAuthLoading(true);
    setAuthError('');

    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const response = await fetch(`${apiBaseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: authName.trim(),
          email: authEmail.trim(),
          password: authPassword,
        }),
      });

      const payload = (await response.json()) as LoginPayload | {error?: string};

      if (!response.ok || !('token' in payload)) {
        const message =
          'error' in payload && payload.error ? payload.error : 'Authentication failed';
        throw new Error(message);
      }

      setToken(payload.token);
      setAuthUser(payload.user);
      setActiveView('subscription');
      setAuthPassword('');
      await persistSessionToStorage({
        token: payload.token,
        user: payload.user,
      });
    } catch (authSubmitError) {
      const message =
        authSubmitError instanceof Error
          ? authSubmitError.message
          : 'Failed to authenticate';
      setAuthError(message);
    } finally {
      setAuthLoading(false);
    }
  }, [apiBaseUrl, authEmail, authName, authPassword, mode]);

  const logout = useCallback(async () => {
    if (!token) {
      return;
    }

    try {
      await fetch(`${apiBaseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
    } catch (_error) {
      // Ignore network errors on logout and clear local session anyway.
    } finally {
      await clearSessionState();
    }
  }, [apiBaseUrl, clearSessionState, token]);

  const startEdit = useCallback((user: UserRecord) => {
    setEditingId(user.id);
    setEditName(user.name);
    setEditEmail(user.email);
  }, []);

  const cancelEdit = useCallback(() => {
    setEditingId(null);
    setEditName('');
    setEditEmail('');
  }, []);

  const saveEdit = useCallback(async () => {
    if (!token || editingId === null) {
      return;
    }

    if (!editName.trim() || !editEmail.trim()) {
      setDashboardError('Name and email are required for update');
      return;
    }

    setEditLoading(true);
    setDashboardError('');

    try {
      const response = await fetch(`${apiBaseUrl}/api/users/${editingId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: editName.trim(),
          email: editEmail.trim(),
        }),
      });

      const payload = (await response.json()) as UserRecord | {error?: string};

      if (!response.ok) {
        const message =
          'error' in payload && payload.error ? payload.error : 'Failed to update user';
        throw new Error(message);
      }

      cancelEdit();
      await loadUsers();
    } catch (updateError) {
      const message =
        updateError instanceof Error ? updateError.message : 'Failed to update user';
      setDashboardError(message);
    } finally {
      setEditLoading(false);
    }
  }, [apiBaseUrl, cancelEdit, editEmail, editName, editingId, loadUsers, token]);

  const deleteUser = useCallback(
    async (id: number) => {
      if (!token) {
        return;
      }

      setDashboardError('');

      try {
        const response = await fetch(`${apiBaseUrl}/api/users/${id}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        const payload = (await response.json()) as {status?: string; error?: string};

        if (!response.ok) {
          throw new Error(payload.error || 'Failed to delete user');
        }

        if (users.length === 1 && page > 1) {
          setPage(current => Math.max(1, current - 1));
          return;
        }

        await loadUsers();
      } catch (deleteError) {
        const message =
          deleteError instanceof Error ? deleteError.message : 'Failed to delete user';
        setDashboardError(message);
      }
    },
    [apiBaseUrl, loadUsers, page, token, users.length],
  );

  const updateUserRole = useCallback(
    async (user: UserRecord, role: UserRole) => {
      if (!token || authUser?.role !== 'admin') {
        return;
      }

      setRoleChangeLoadingId(user.id);
      setDashboardError('');

      try {
        const response = await fetch(`${apiBaseUrl}/api/users/${user.id}/role`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({role}),
        });

        const payload = (await response.json()) as UserRecord | {error?: string};

        if (!response.ok) {
          const message =
            'error' in payload && payload.error
              ? payload.error
              : 'Failed to update role';
          throw new Error(message);
        }

        await loadUsers();
      } catch (roleError) {
        const message =
          roleError instanceof Error ? roleError.message : 'Failed to update role';
        setDashboardError(message);
      } finally {
        setRoleChangeLoadingId(null);
      }
    },
    [apiBaseUrl, authUser?.role, loadUsers, token],
  );

  const onSearchSubmit = useCallback(() => {
    setAppliedSearch(search.trim());
    setPage(1);
    if (page === 1) {
      loadUsers();
    }
  }, [loadUsers, page, search]);

  if (isRestoringSession) {
    return (
      <SafeAreaView style={styles.page}>
        <View style={styles.card}>
          <Text style={styles.badge}>iSave Cloud</Text>
          <Text style={styles.title}>Restoring Session</Text>
          <View style={styles.loaderRow}>
            <ActivityIndicator size="small" color="#0c4a6e" />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  if (!token) {
    return (
      <SafeAreaView style={styles.page}>
        <View style={styles.card}>
          <Text style={styles.badge}>iSave Cloud</Text>
          <Text style={styles.title}>Sign In</Text>
          <Text style={styles.subtitle}>
            {mode === 'register'
              ? isWeb
                ? 'Create your web account to access user management features.'
                : 'Create your account stored in PostgreSQL.'
              : isWeb
                ? 'Welcome to the iSave Cloud web portal. Sign in to continue.'
                : 'Authenticate to open the dashboard.'}
          </Text>

          <View style={styles.formRow}>
            {mode === 'register' ? (
              <TextInput
                value={authName}
                onChangeText={setAuthName}
                placeholder="Full name"
                placeholderTextColor="#64748b"
                style={styles.input}
              />
            ) : null}

            <TextInput
              value={authEmail}
              onChangeText={setAuthEmail}
              placeholder="Email"
              autoCapitalize="none"
              keyboardType="email-address"
              placeholderTextColor="#64748b"
              style={styles.input}
            />

            <TextInput
              value={authPassword}
              onChangeText={setAuthPassword}
              placeholder="Password"
              secureTextEntry
              placeholderTextColor="#64748b"
              style={styles.input}
            />

            {!!authError ? <Text style={styles.errorText}>{authError}</Text> : null}

            <Pressable
              onPress={submitAuth}
              disabled={authLoading}
              style={({pressed}) => [
                styles.button,
                pressed && !authLoading ? styles.buttonPressed : null,
                authLoading ? styles.buttonDisabled : null,
              ]}>
              <Text style={styles.buttonText}>
                {authLoading
                  ? 'Please wait...'
                  : mode === 'register'
                    ? 'Create Account'
                    : 'Login'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                setMode(current => (current === 'login' ? 'register' : 'login'));
                setAuthError('');
              }}
              style={({pressed}) => [
                styles.buttonSecondary,
                pressed ? styles.buttonPressed : null,
              ]}>
              <Text style={styles.buttonSecondaryText}>
                {mode === 'register'
                  ? 'Already have an account? Login'
                  : 'Create new account'}
              </Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.page}>
      <View style={styles.card}>
        <Text style={styles.badge}>iSave Cloud</Text>
        <Text style={styles.title}>
          {activeView === 'home'
            ? 'Home'
            : activeView === 'dashboard'
              ? 'Dashboard'
              : 'Subscription'}
        </Text>
        <Text style={styles.subtitle}>
          Signed in as {authUser?.name} ({authUser?.email}) [{authUser?.role}]
        </Text>

        <View style={styles.headerRow}>
          <Text style={styles.statusLabel}>API: {apiBaseUrl}</Text>
          <Pressable
            onPress={logout}
            style={({pressed}) => [
              styles.smallButton,
              pressed ? styles.buttonPressed : null,
            ]}>
            <Text style={styles.smallButtonText}>Logout</Text>
          </Pressable>
        </View>

        <View style={styles.viewTabsRow}>
          <Pressable
            onPress={() => setActiveView('home')}
            style={({pressed}) => [
              styles.viewTab,
              activeView === 'home' ? styles.viewTabActive : null,
              pressed ? styles.buttonPressed : null,
            ]}>
            <Text
              style={[
                styles.viewTabText,
                activeView === 'home' ? styles.viewTabTextActive : null,
              ]}>
              Home
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setActiveView('dashboard')}
            style={({pressed}) => [
              styles.viewTab,
              activeView === 'dashboard' ? styles.viewTabActive : null,
              pressed ? styles.buttonPressed : null,
            ]}>
            <Text
              style={[
                styles.viewTabText,
                activeView === 'dashboard' ? styles.viewTabTextActive : null,
              ]}>
              Dashboard
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setActiveView('subscription')}
            style={({pressed}) => [
              styles.viewTab,
              activeView === 'subscription' ? styles.viewTabActive : null,
              pressed ? styles.buttonPressed : null,
            ]}>
            <Text
              style={[
                styles.viewTabText,
                activeView === 'subscription' ? styles.viewTabTextActive : null,
              ]}>
              Subscription
            </Text>
          </Pressable>
        </View>

        {activeView === 'home' ? (
          <View style={styles.landingPanel}>
            <Text style={styles.landingHeading}>Welcome back, {authUser?.name}</Text>
            <Text style={styles.landingBody}>
              {isWeb
                ? 'Your account is active. Use this home page to orient yourself, then open Dashboard to search, edit, and manage users.'
                : 'Your account is authenticated and connected to PostgreSQL. Use Dashboard to search, edit, and manage users.'}
            </Text>
            {isWeb ? (
              <View style={styles.quickCardsRow}>
                <View style={styles.quickCard}>
                  <Text style={styles.quickCardTitle}>Search Users</Text>
                  <Text style={styles.quickCardBody}>Find users by name or email in seconds.</Text>
                </View>
                <View style={styles.quickCard}>
                  <Text style={styles.quickCardTitle}>Manage Profiles</Text>
                  <Text style={styles.quickCardBody}>Edit account details and keep records up to date.</Text>
                </View>
                <View style={styles.quickCard}>
                  <Text style={styles.quickCardTitle}>Access Control</Text>
                  <Text style={styles.quickCardBody}>Admins can promote or demote user roles safely.</Text>
                </View>
              </View>
            ) : null}
            <View style={styles.statusRow}>
              <Text style={styles.statusLabel}>
                Snapshot: {totalUsers} user{totalUsers === 1 ? '' : 's'} in database
              </Text>
            </View>

            <Pressable
              onPress={() => setActiveView('dashboard')}
              style={({pressed}) => [styles.button, pressed ? styles.buttonPressed : null]}>
              <Text style={styles.buttonText}>Go to Dashboard</Text>
            </Pressable>
          </View>
        ) : null}

        {activeView === 'subscription' ? (
          <View style={styles.landingPanel}>
            <Text style={styles.landingHeading}>Subscription & Billing</Text>
            <Text style={styles.landingBody}>
              Test RevenueCat purchase, entitlement checks, paywall presentation, and restore flows from this dedicated screen.
            </Text>

            <View style={styles.subscriptionPanel}>
              <Text style={styles.subscriptionPanelTitle}>RevenueCat Subscription</Text>
              <Text style={styles.subscriptionStatusText}>
                Entitlement ({'iSaveCloud Application Pro'}): {proEntitlementActive ? 'Active' : 'Inactive'}
              </Text>
              {!!subscriptionMessage ? <Text style={styles.subscriptionMessage}>{subscriptionMessage}</Text> : null}

              <View style={styles.subscriptionActionGrid}>
                <Pressable
                  onPress={checkProAccess}
                  disabled={subscriptionActionLoading}
                  style={({pressed}) => [
                    styles.smallButton,
                    subscriptionActionLoading ? styles.buttonDisabled : null,
                    pressed && !subscriptionActionLoading ? styles.buttonPressed : null,
                  ]}>
                  <Text style={styles.smallButtonText}>Check Pro Access</Text>
                </Pressable>

                <Pressable
                  onPress={openPaywall}
                  disabled={subscriptionActionLoading}
                  style={({pressed}) => [
                    styles.smallButton,
                    subscriptionActionLoading ? styles.buttonDisabled : null,
                    pressed && !subscriptionActionLoading ? styles.buttonPressed : null,
                  ]}>
                  <Text style={styles.smallButtonText}>Open Paywall</Text>
                </Pressable>

                <Pressable
                  onPress={restorePurchases}
                  disabled={subscriptionActionLoading}
                  style={({pressed}) => [
                    styles.smallButton,
                    subscriptionActionLoading ? styles.buttonDisabled : null,
                    pressed && !subscriptionActionLoading ? styles.buttonPressed : null,
                  ]}>
                  <Text style={styles.smallButtonText}>Restore Purchases</Text>
                </Pressable>
              </View>

              <View style={styles.subscriptionActionGrid}>
                <Pressable
                  onPress={() => startPlanPurchase('basic')}
                  disabled={subscriptionActionLoading}
                  style={({pressed}) => [
                    styles.smallButton,
                    subscriptionActionLoading ? styles.buttonDisabled : null,
                    pressed && !subscriptionActionLoading ? styles.buttonPressed : null,
                  ]}>
                  <Text style={styles.smallButtonText}>Buy Basic (monthly)</Text>
                </Pressable>

                <Pressable
                  onPress={() => startPlanPurchase('pro')}
                  disabled={subscriptionActionLoading}
                  style={({pressed}) => [
                    styles.smallButton,
                    subscriptionActionLoading ? styles.buttonDisabled : null,
                    pressed && !subscriptionActionLoading ? styles.buttonPressed : null,
                  ]}>
                  <Text style={styles.smallButtonText}>Buy Pro (monthly_2)</Text>
                </Pressable>

                <Pressable
                  onPress={() => startPlanPurchase('enterprise')}
                  disabled={subscriptionActionLoading}
                  style={({pressed}) => [
                    styles.smallButton,
                    subscriptionActionLoading ? styles.buttonDisabled : null,
                    pressed && !subscriptionActionLoading ? styles.buttonPressed : null,
                  ]}>
                  <Text style={styles.smallButtonText}>Buy Enterprise (monthly_3)</Text>
                </Pressable>
              </View>
            </View>

            <Pressable
              onPress={() => setActiveView('home')}
              style={({pressed}) => [styles.buttonSecondary, pressed ? styles.buttonPressed : null]}>
              <Text style={styles.buttonSecondaryText}>Back to Home</Text>
            </Pressable>
          </View>
        ) : null}

        {activeView === 'dashboard' ? (
          <>

        <View style={styles.formRow}>
          <Text style={styles.helperText}>
            Use search to quickly find people, then open actions to update details or manage access.
          </Text>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search by name or email"
            placeholderTextColor="#64748b"
            style={styles.input}
            onSubmitEditing={onSearchSubmit}
          />
          <View style={styles.actionRow}>
            <Pressable
              onPress={onSearchSubmit}
              style={({pressed}) => [
                styles.button,
                pressed ? styles.buttonPressed : null,
              ]}>
              <Text style={styles.buttonText}>Find Users</Text>
            </Pressable>
            <Pressable
              onPress={loadUsers}
              disabled={loading}
              style={({pressed}) => [
                styles.buttonSecondary,
                pressed && !loading ? styles.buttonPressed : null,
                loading ? styles.buttonDisabled : null,
              ]}>
              <Text style={styles.buttonSecondaryText}>
                {loading ? 'Reloading...' : 'Reload List'}
              </Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>
            Showing {totalUsers} user{totalUsers === 1 ? '' : 's'} | Page {page} of {totalPages}
          </Text>
          {!!dashboardError ? <Text style={styles.errorText}>{dashboardError}</Text> : null}
        </View>

        {loading ? (
          <View style={styles.loaderRow}>
            <ActivityIndicator size="small" color="#0c4a6e" />
          </View>
        ) : (
          <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}>
            <FlatList
              data={users}
              scrollEnabled={false}
              keyExtractor={item => String(item.id)}
              ListEmptyComponent={
                <Text style={styles.emptyText}>
                  No users match this search yet. Try a different name or clear your search.
                </Text>
              }
              renderItem={({item}) => {
                const isEditing = editingId === item.id;

                return (
                  <View style={styles.userRow}>
                    {isEditing ? (
                      <View style={styles.formRowCompact}>
                        <TextInput
                          value={editName}
                          onChangeText={setEditName}
                          placeholder="Name"
                          placeholderTextColor="#64748b"
                          style={styles.input}
                        />
                        <TextInput
                          value={editEmail}
                          onChangeText={setEditEmail}
                          placeholder="Email"
                          autoCapitalize="none"
                          keyboardType="email-address"
                          placeholderTextColor="#64748b"
                          style={styles.input}
                        />
                        <View style={styles.actionRow}>
                          <Pressable
                            onPress={saveEdit}
                            disabled={editLoading}
                            style={({pressed}) => [
                              styles.button,
                              pressed && !editLoading ? styles.buttonPressed : null,
                              editLoading ? styles.buttonDisabled : null,
                            ]}>
                            <Text style={styles.buttonText}>
                              {editLoading ? 'Saving...' : 'Save'}
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={cancelEdit}
                            style={({pressed}) => [
                              styles.buttonSecondary,
                              pressed ? styles.buttonPressed : null,
                            ]}>
                            <Text style={styles.buttonSecondaryText}>Cancel</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <>
                        <Text style={styles.userName}>{item.name}</Text>
                        <Text style={styles.userEmail}>
                          {item.email} | role: {item.role}
                        </Text>
                        <View style={styles.userActionRow}>
                          {authUser?.role === 'admin' || authUser?.id === item.id ? (
                            <>
                              <Pressable
                                onPress={() => startEdit(item)}
                                style={({pressed}) => [
                                  styles.smallButton,
                                  pressed ? styles.buttonPressed : null,
                                ]}>
                                <Text style={styles.smallButtonText}>Edit Details</Text>
                              </Pressable>
                              <Pressable
                                onPress={() => deleteUser(item.id)}
                                style={({pressed}) => [
                                  styles.smallButtonDanger,
                                  pressed ? styles.buttonPressed : null,
                                ]}>
                                <Text style={styles.smallButtonDangerText}>Remove User</Text>
                              </Pressable>
                            </>
                          ) : null}

                          {authUser?.role === 'admin' && authUser.id !== item.id ? (
                            <Pressable
                              onPress={() =>
                                updateUserRole(item, item.role === 'admin' ? 'user' : 'admin')
                              }
                              disabled={roleChangeLoadingId === item.id}
                              style={({pressed}) => [
                                styles.smallButton,
                                roleChangeLoadingId === item.id
                                  ? styles.buttonDisabled
                                  : null,
                                pressed && roleChangeLoadingId !== item.id
                                  ? styles.buttonPressed
                                  : null,
                              ]}>
                              <Text style={styles.smallButtonText}>
                                {roleChangeLoadingId === item.id
                                  ? 'Updating...'
                                  : item.role === 'admin'
                                    ? 'Set as User'
                                    : 'Set as Admin'}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </>
                    )}
                  </View>
                );
              }}
            />
          </ScrollView>
        )}

        <View style={styles.paginationRow}>
          <Pressable
            onPress={() => setPage(current => Math.max(1, current - 1))}
            disabled={page <= 1}
            style={({pressed}) => [
              styles.buttonSecondary,
              page <= 1 ? styles.buttonDisabled : null,
              pressed && page > 1 ? styles.buttonPressed : null,
            ]}>
            <Text style={styles.buttonSecondaryText}>Previous Page</Text>
          </Pressable>
          <Pressable
            onPress={() => setPage(current => Math.min(totalPages, current + 1))}
            disabled={page >= totalPages}
            style={({pressed}) => [
              styles.button,
              page >= totalPages ? styles.buttonDisabled : null,
              pressed && page < totalPages ? styles.buttonPressed : null,
            ]}>
            <Text style={styles.buttonText}>Next Page</Text>
          </Pressable>
        </View>
          </>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#f4f8fb',
  },
  card: {
    width: '100%',
    maxWidth: 720,
    padding: 24,
    borderRadius: 14,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#d7e2eb',
    maxHeight: '96%',
  },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: 'hidden',
    fontSize: 12,
    fontWeight: '600',
    color: '#0c4a6e',
    backgroundColor: '#dbeafe',
  },
  title: {
    marginTop: 14,
    fontSize: 28,
    fontWeight: '700',
    color: '#0f172a',
  },
  subtitle: {
    marginTop: 8,
    fontSize: 16,
    lineHeight: 22,
    color: '#475569',
  },
  statusRow: {
    marginTop: 14,
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  statusLabel: {
    fontSize: 13,
    color: '#64748b',
  },
  headerRow: {
    marginTop: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  viewTabsRow: {
    marginTop: 12,
    flexDirection: 'row',
    gap: 8,
  },
  viewTab: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f1f5f9',
  },
  viewTabActive: {
    borderColor: '#0c4a6e',
    backgroundColor: '#dbeafe',
  },
  viewTabText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  viewTabTextActive: {
    color: '#0c4a6e',
  },
  landingPanel: {
    marginTop: 14,
    gap: 12,
  },
  landingHeading: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0f172a',
  },
  landingBody: {
    fontSize: 15,
    lineHeight: 22,
    color: '#475569',
  },
  quickCardsRow: {
    gap: 8,
  },
  quickCard: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#dbe4ee',
    backgroundColor: '#f8fafc',
    padding: 10,
  },
  quickCardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
  },
  quickCardBody: {
    marginTop: 4,
    fontSize: 13,
    color: '#475569',
  },
  subscriptionPanel: {
    marginTop: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#dbe4ee',
    backgroundColor: '#f8fafc',
    padding: 10,
    gap: 8,
  },
  subscriptionPanelTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  subscriptionStatusText: {
    fontSize: 13,
    color: '#0f172a',
    fontWeight: '600',
  },
  subscriptionMessage: {
    fontSize: 12,
    color: '#475569',
  },
  subscriptionActionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  errorText: {
    marginTop: 8,
    color: '#b91c1c',
    fontSize: 13,
  },
  formRow: {
    marginTop: 18,
    gap: 8,
  },
  formRowCompact: {
    gap: 8,
  },
  helperText: {
    fontSize: 13,
    lineHeight: 18,
    color: '#64748b',
  },
  input: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#ffffff',
    paddingHorizontal: 12,
    fontSize: 15,
    color: '#0f172a',
  },
  actionRow: {
    marginTop: 6,
    flexDirection: 'row',
    gap: 10,
  },
  button: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0c4a6e',
  },
  buttonSecondary: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#e2e8f0',
  },
  buttonPressed: {
    opacity: 0.9,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#ffffff',
  },
  buttonSecondaryText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0f172a',
  },
  loaderRow: {
    marginTop: 16,
    marginBottom: 8,
  },
  listScroll: {
    marginTop: 10,
    maxHeight: 300,
  },
  listContent: {
    gap: 8,
    paddingBottom: 6,
  },
  emptyText: {
    color: '#64748b',
    fontSize: 14,
  },
  userRow: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
    padding: 12,
  },
  userName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0f172a',
  },
  userEmail: {
    marginTop: 4,
    fontSize: 13,
    color: '#475569',
  },
  userActionRow: {
    marginTop: 10,
    flexDirection: 'row',
    gap: 10,
  },
  smallButton: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#dbeafe',
  },
  smallButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0c4a6e',
  },
  smallButtonDanger: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#fee2e2',
  },
  smallButtonDangerText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#991b1b',
  },
  paginationRow: {
    marginTop: 12,
    flexDirection: 'row',
    gap: 10,
  },
});

export default App;

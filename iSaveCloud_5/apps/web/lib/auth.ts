"use client";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { tokenStore } from "./token-store";
import type { AuthResponse, User } from "./types";
export function useMe() { return useQuery({ queryKey: ["me"], queryFn: () => api.get<User>("/auth/me"), retry: false }); }
export function useLogin() {
  const qc = useQueryClient(); const router = useRouter();
  return useMutation({ mutationFn: (body: { email: string; password: string }) => api.post<AuthResponse>("/auth/login", body), onSuccess: (data) => { tokenStore.set(data.accessToken, data.refreshToken); qc.setQueryData(["me"], data.user); router.push("/dashboard"); } });
}
export function useRegister() {
  const qc = useQueryClient(); const router = useRouter();
  return useMutation({ mutationFn: (body: { name: string; email: string; password: string }) => api.post<AuthResponse>("/auth/register", body), onSuccess: (data) => { tokenStore.set(data.accessToken, data.refreshToken); qc.setQueryData(["me"], data.user); router.push("/dashboard"); } });
}
export function logout() { tokenStore.clear(); window.location.href = "/login"; }

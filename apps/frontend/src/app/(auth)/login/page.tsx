'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth.store';
import type { User, Organization } from '@/stores/auth.store';
import { Zap, Eye, EyeOff, Loader2, Server, Shield } from 'lucide-react';

const loginSchema = z.object({
  login: z.string().min(1, 'Email or username is required'),
  password: z.string().min(1, 'Password is required'),
  mfaCode: z.string().optional(),
});

const ldapLoginSchema = z.object({
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormData = z.infer<typeof loginSchema>;
type LdapLoginData = z.infer<typeof ldapLoginSchema>;

interface LoginResponse {
  user: User;
  tokens: { accessToken: string; refreshToken: string; expiresIn?: number } | null;
  organizations: Organization[];
  requiresMfa?: boolean;
}

export default function LoginPage() {
  const router = useRouter();
  const { setAuth } = useAuthStore();
  const [showPassword, setShowPassword] = useState(false);
  const [isLdap, setIsLdap] = useState(false);
  const [requiresMfa, setRequiresMfa] = useState(false);
  const [mfaToken, setMfaToken] = useState('');

  const form = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: { login: '', password: '', mfaCode: '' },
  });

  const ldapForm = useForm<LdapLoginData>({
    resolver: zodResolver(ldapLoginSchema),
    defaultValues: { username: '', password: '' },
  });

  const { isSubmitting, errors } = form.formState;

  const handleLogin = async (data: LoginFormData) => {
    try {
      const payload: Record<string, string> = {
        password: data.password,
      };

      if (data.login.includes('@')) {
        payload.email = data.login;
      } else {
        payload.username = data.login;
      }

      if (requiresMfa && data.mfaCode) {
        payload.mfaCode = data.mfaCode;
        payload.mfaToken = mfaToken;
      }

      const response = await api.post<{ data: LoginResponse }>('/auth/login', payload);
      const res = response.data.data;

      if (res.requiresMfa) {
        setRequiresMfa(true);
        setMfaToken((res as LoginResponse & { mfaToken?: string }).mfaToken ?? '');
        toast.info('Please enter your MFA code');
        return;
      }

      if (!res.tokens?.accessToken) {
        toast.error('Login succeeded but no session token was returned');
        return;
      }
      setAuth(res.user, res.tokens.accessToken, res.tokens.refreshToken, res.organizations ?? []);
      toast.success(`Welcome back, ${res.user.firstName || res.user.username}!`);
      router.push('/dashboard');
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Invalid credentials';
      toast.error(message);
    }
  };

  const handleLdapLogin = async (data: LdapLoginData) => {
    try {
      const response = await api.post<{ data: LoginResponse }>('/auth/ldap/login', data);
      const res = response.data.data;
      if (!res.tokens?.accessToken) {
        toast.error('Login succeeded but no session token was returned');
        return;
      }
      setAuth(res.user, res.tokens.accessToken, res.tokens.refreshToken, res.organizations ?? []);
      toast.success(`Welcome, ${res.user.firstName || res.user.username}!`);
      router.push('/dashboard');
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'LDAP authentication failed';
      toast.error(message);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm">
        {/* Branding */}
        <div className="mb-8 flex flex-col items-center gap-3">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary shadow-lg shadow-primary/20">
            <Zap className="h-7 w-7 text-primary-foreground" />
          </div>
          <div className="text-center">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">NexusBMC</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Out-of-Band Infrastructure Management
            </p>
          </div>
        </div>

        {/* Card */}
        <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
          {/* LDAP toggle */}
          <div className="mb-5 flex rounded-lg bg-muted p-1">
            <button
              type="button"
              onClick={() => setIsLdap(false)}
              className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
                !isLdap ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="flex items-center justify-center gap-1.5">
                <Server className="h-3.5 w-3.5" />
                Local
              </span>
            </button>
            <button
              type="button"
              onClick={() => setIsLdap(true)}
              className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
                isLdap ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="flex items-center justify-center gap-1.5">
                <Shield className="h-3.5 w-3.5" />
                LDAP
              </span>
            </button>
          </div>

          {!isLdap ? (
            <form onSubmit={form.handleSubmit(handleLogin)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Email or Username</label>
                <input
                  {...form.register('login')}
                  type="text"
                  placeholder="admin@nexusbmc.io"
                  autoComplete="username"
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
                {errors.login && (
                  <p className="text-xs text-red-500">{errors.login.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Password</label>
                <div className="relative">
                  <input
                    {...form.register('password')}
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 pr-10 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {errors.password && (
                  <p className="text-xs text-red-500">{errors.password.message}</p>
                )}
              </div>

              {requiresMfa && (
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">MFA Code</label>
                  <input
                    {...form.register('mfaCode')}
                    type="text"
                    placeholder="000000"
                    maxLength={6}
                    autoComplete="one-time-code"
                    className="w-full rounded-lg border border-primary bg-primary/5 px-3 py-2 text-sm tracking-widest placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <p className="text-xs text-muted-foreground">
                    Enter the 6-digit code from your authenticator app
                  </p>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {requiresMfa ? 'Verify & Sign in' : 'Sign in'}
              </button>
            </form>
          ) : (
            <form onSubmit={ldapForm.handleSubmit(handleLdapLogin)} className="space-y-4">
              <div className="rounded-lg border border-blue-500/20 bg-blue-500/5 p-3">
                <p className="text-xs text-blue-600 dark:text-blue-400">
                  Sign in with your corporate LDAP/Active Directory credentials.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Username</label>
                <input
                  {...ldapForm.register('username')}
                  type="text"
                  placeholder="DOMAIN\\username or username"
                  autoComplete="username"
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
                {ldapForm.formState.errors.username && (
                  <p className="text-xs text-red-500">{ldapForm.formState.errors.username.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Password</label>
                <div className="relative">
                  <input
                    {...ldapForm.register('password')}
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 pr-10 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {ldapForm.formState.errors.password && (
                  <p className="text-xs text-red-500">{ldapForm.formState.errors.password.message}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={ldapForm.formState.isSubmitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {ldapForm.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Sign in with LDAP
              </button>
            </form>
          )}
        </div>

        <p className="mt-4 text-center text-xs text-muted-foreground">
          NexusBMC &copy; {new Date().getFullYear()} &mdash; Enterprise Infrastructure Management
        </p>
      </div>
    </div>
  );
}

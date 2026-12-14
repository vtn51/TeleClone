import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/services/api';
import { emailSchema } from '@/utils/validators';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export const ForgotPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const [step, setStep] = useState<'request' | 'reset'>('request');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [devTokenNotice, setDevTokenNotice] = useState('');
  const [loading, setLoading] = useState(false);

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedEmail = emailSchema.safeParse(email);
    if (!parsedEmail.success) {
      toast.error(parsedEmail.error.errors[0]?.message || 'Please enter a valid email address');
      return;
    }
    setLoading(true);
    try {
      const res = await authApi.forgotPassword(parsedEmail.data);
      toast.success(res.message);
      if (res.devResetToken) {
        setDevTokenNotice(res.devResetToken);
        setToken(res.devResetToken);
      }
      setStep('reset');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await authApi.resetPassword({ token, newPassword });
      toast.success(res.message);
      navigate('/login');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to reset password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F4F4F5] px-4 py-8 dark:bg-[#0E1621]">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl sm:p-8">
        <Link
          to="/login"
          className="mb-5 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Sign In
        </Link>

        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#3390EC]/15 text-[#3390EC]">
            <KeyRound className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold">
            {step === 'request' ? 'Forgot your password?' : 'Set a new password'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {step === 'request'
              ? 'Enter your registered email to generate a secure reset token'
              : 'Paste your reset token and enter a new password'}
          </p>
        </div>

        {step === 'request' ? (
          <form onSubmit={handleRequestReset} className="space-y-4">
            <Input
              type="email"
              required
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" className="w-full" size="lg" disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send Reset Token'}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleResetPassword} className="space-y-4">
            {devTokenNotice && (
              <div className="rounded-xl border border-[#3390EC]/30 bg-[#3390EC]/10 p-3 text-xs">
                <p className="font-semibold text-[#3390EC]">Development Reset Token:</p>
                <p className="mt-1 break-all font-mono text-foreground">{devTokenNotice}</p>
              </div>
            )}
            <Input
              required
              placeholder="Reset token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <Input
              type="password"
              required
              minLength={6}
              placeholder="New password (min 6 chars)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <Button type="submit" className="w-full" size="lg" disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Reset Password'}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
};

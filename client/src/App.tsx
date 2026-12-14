import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { ThemeProvider } from '@/context/ThemeContext';
import { AuthProvider } from '@/context/AuthContext';
import { SocketProvider } from '@/context/SocketContext';
import { CallProvider } from '@/context/CallContext';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { CallOverlay } from '@/components/chat/CallOverlay';
import { LoginPage } from '@/pages/LoginPage';
import { RegisterPage } from '@/pages/RegisterPage';
import { ForgotPasswordPage } from '@/pages/ForgotPasswordPage';
import { MainChatDashboardPage } from '@/pages/MainChatDashboardPage';
import { GroupChatPage, PrivateChatPage } from '@/pages/ConversationChatPages';
import { UserProfilePage } from '@/pages/UserProfilePage';
import { EditProfilePage } from '@/pages/EditProfilePage';
import { ContactsPage } from '@/pages/ContactsPage';
import { ArchivedChatsPage } from '@/pages/ArchivedChatsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { SearchResultsPage } from '@/pages/SearchResultsPage';
import { NewGroupPage } from '@/pages/NewGroupPage';
import { NotificationsPage } from '@/pages/NotificationsPage';
import { CallsPage } from '@/pages/CallsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <SocketProvider>
            <CallProvider>
              <BrowserRouter>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/forgot-password" element={<ForgotPasswordPage />} />

                  <Route element={<ProtectedRoute />}>
                    <Route path="/" element={<MainChatDashboardPage />} />
                    <Route path="/chat/:conversationId" element={<PrivateChatPage />} />
                    <Route path="/group/:conversationId" element={<GroupChatPage />} />
                    <Route path="/profile" element={<UserProfilePage />} />
                    <Route path="/profile/edit" element={<EditProfilePage />} />
                    <Route path="/profile/:userId" element={<UserProfilePage />} />
                    <Route path="/contacts" element={<ContactsPage />} />
                    <Route path="/calls" element={<CallsPage />} />
                    <Route path="/archived" element={<ArchivedChatsPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="/search" element={<SearchResultsPage />} />
                    <Route path="/groups/new" element={<NewGroupPage />} />
                    <Route path="/notifications" element={<NotificationsPage />} />
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </BrowserRouter>
              <CallOverlay />
              <Toaster position="top-right" richColors closeButton />
            </CallProvider>
          </SocketProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;

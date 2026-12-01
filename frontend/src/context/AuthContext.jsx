import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authApi } from '../api/authApi';
import { SESSION_REJECTED } from '../api/client';
import { setTokenCookie, getTokenCookie, removeTokenCookie } from '../utils/cookies';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('user');
    return saved ? JSON.parse(saved) : null;
  });
  const [token, setToken] = useState(() => getTokenCookie());
  const [loading, setLoading] = useState(true);

  const logout = useCallback(() => {
    removeTokenCookie();
    localStorage.removeItem('user');
    setUser(null);
    setToken(null);
  }, []);

  useEffect(() => {
    window.addEventListener(SESSION_REJECTED, logout);
    return () => window.removeEventListener(SESSION_REJECTED, logout);
  }, [logout]);

  useEffect(() => {
    const checkSession = async () => {
      const activeToken = getTokenCookie();
      if (!activeToken) {
        setUser(null);
        setToken(null);
        setLoading(false);
        return;
      }

      try {
        const response = await authApi.getMe();
        if (response?.user) {
          setUser(response.user);
          localStorage.setItem('user', JSON.stringify(response.user));
        }
      } catch {
        removeTokenCookie();
        localStorage.removeItem('user');
        setUser(null);
        setToken(null);
      } finally {
        setLoading(false);
      }
    };

    checkSession();
  }, []);

  const login = async (email, password) => {
    const response = await authApi.login({ email, password });
    if (response?.access_token) {
      setTokenCookie(response.access_token);
      setToken(response.access_token);
    }
    if (response?.user) {
      setUser(response.user);
      localStorage.setItem('user', JSON.stringify(response.user));
    }
    return response.user;
  };

  const updateUserProfile = (updatedUserData) => {
    setUser(updatedUserData);
    localStorage.setItem('user', JSON.stringify(updatedUserData));
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout, updateUserProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

"use client";

import { useEffect, useState, createContext, useContext } from "react";

type Theme = "light" | "dark";

const ThemeContext = createContext<{
  theme: Theme;
  toggleTheme: () => void;
}>({
  theme: "light",
  toggleTheme: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const saved = localStorage.getItem("bilimind-theme") as Theme | null;
    const active = saved === "dark" || saved === "light" ? saved : "light";
    document.documentElement.setAttribute("data-theme", active);
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setTheme(active);
      setMounted(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleTheme = () => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    localStorage.setItem("bilimind-theme", next);
    document.documentElement.setAttribute("data-theme", next);
  };

  // 防止 SSR 闪烁
  if (!mounted) {
    return <>{children}</>;
  }

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

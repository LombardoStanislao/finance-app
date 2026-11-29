import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../context/ThemeContext'
import { cn } from '../lib/utils'

interface ThemeToggleProps {
  className?: string
}

export default function ThemeToggle({ className }: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme()

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Passa alla modalità chiara' : 'Passa alla modalità scura'}
      title={isDark ? 'Modalità chiara' : 'Modalità scura'}
      className={cn(
        'relative p-2 rounded-full border transition-all active:scale-95',
        'bg-gray-50 hover:bg-gray-100 text-gray-600 border-gray-100',
        'dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-amber-300 dark:border-slate-700',
        className
      )}
    >
      <div className="relative w-5 h-5">
        <Sun
          className={cn(
            'w-5 h-5 absolute inset-0 transition-all duration-300',
            isDark ? 'rotate-0 scale-100 opacity-100' : '-rotate-90 scale-0 opacity-0'
          )}
        />
        <Moon
          className={cn(
            'w-5 h-5 absolute inset-0 transition-all duration-300',
            isDark ? 'rotate-90 scale-0 opacity-0' : 'rotate-0 scale-100 opacity-100'
          )}
        />
      </div>
    </button>
  )
}

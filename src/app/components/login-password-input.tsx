"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

type LoginPasswordInputProps = {
  id: string;
  defaultValue: string;
  placeholder: string;
};

export default function LoginPasswordInput({
  id,
  defaultValue,
  placeholder,
}: LoginPasswordInputProps) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className="flex rounded-lg border border-zinc-700 bg-zinc-800 focus-within:border-yellow-500">
      <input
        id={id}
        name="password"
        type={showPassword ? "text" : "password"}
        autoComplete="current-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        defaultValue={defaultValue}
        required
        className="min-w-0 flex-1 rounded-l-lg bg-transparent px-4 py-3 focus:outline-none [&::-ms-reveal]:hidden"
        placeholder={placeholder}
      />
      <button
        type="button"
        aria-label={showPassword ? "Hide password" : "Show password"}
        aria-controls={id}
        onClick={() => setShowPassword((visible) => !visible)}
        className="flex w-12 shrink-0 cursor-pointer items-center justify-center rounded-r-lg text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-yellow-500"
      >
        {showPassword ? (
          <EyeOff size={18} aria-hidden="true" />
        ) : (
          <Eye size={18} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

import { Upload } from "lucide-react";

export function App() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-8 bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="w-full max-w-xl flex flex-col items-center gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">OmegaCompress</h1>
        <div className="w-full h-64 rounded-2xl border-2 border-dashed border-slate-300 dark:border-zinc-700 bg-white/60 dark:bg-zinc-900/50 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-zinc-400">
          <Upload className="w-10 h-10 stroke-[1.5]" />
          <p className="text-sm">Drop zone</p>
        </div>
      </div>
    </main>
  );
}

export default App;

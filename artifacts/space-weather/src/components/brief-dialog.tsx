import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function BriefDialog({ open, onOpenChange, text }: { open: boolean; onOpenChange: (o: boolean) => void; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl bg-card border-border" data-testid="dialog-brief">
        <DialogHeader>
          <DialogTitle className="font-display uppercase tracking-wide">Operator mission brief</DialogTitle>
          <DialogDescription>Plain text, built from the data on screen for the selected mode and period. Paste into chat, email or a log.</DialogDescription>
        </DialogHeader>
        <div className="text-center text-[10px] font-mono font-bold tracking-[0.3em] bg-[#2fbf7a]/15 text-[#2fbf7a] rounded py-0.5">UNCLASSIFIED</div>
        <pre className="max-h-[60vh] overflow-auto rounded-md border border-border bg-background/70 p-3 text-[11px] leading-relaxed font-mono whitespace-pre-wrap" data-testid="text-brief">{text}</pre>
        <div className="flex justify-end">
          <button onClick={copy} className="h-9 px-4 flex items-center gap-2 rounded-md bg-primary text-primary-foreground font-display text-xs font-bold uppercase" data-testid="button-copy-brief">
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? "Copied" : "Copy brief"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

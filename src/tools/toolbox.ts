import type { Editor, ToolName } from '../editor';
import { BoxTool, EraserTool, FreehandTool } from './draw';
import { EyedropperTool, GradientTool, KnifeTool, ReferenceTool, TextTool } from './edit';
import { NodeTool } from './node';
import { PenTool } from './pen';
import { SelectTool } from './select';
import type { Tool } from './tool';

/** Owns one instance of each tool and closes the pending work of a tool being left. */
export class Toolbox {
  private readonly tools: Record<ToolName, Tool>;
  private active: ToolName;

  constructor(private readonly editor: Editor) {
    this.tools = {
      select: new SelectTool(editor),
      node: new NodeTool(editor),
      pen: new PenTool(editor),
      pencil: new FreehandTool(editor, false),
      brush: new FreehandTool(editor, true),
      rect: BoxTool.rect(editor),
      ellipse: BoxTool.ellipse(editor),
      text: new TextTool(editor),
      eraser: new EraserTool(editor),
      knife: new KnifeTool(editor),
      gradient: new GradientTool(editor),
      eyedropper: new EyedropperTool(editor),
      reference: new ReferenceTool(editor),
    };
    this.active = editor.tool;
    editor.subscribe(() => {
      if (editor.tool === this.active) return;
      const left = this.tools[this.active];
      this.active = editor.tool;
      left.cancel();
      left.finish?.();
    });
  }

  get current(): Tool {
    return this.tools[this.editor.tool];
  }
}

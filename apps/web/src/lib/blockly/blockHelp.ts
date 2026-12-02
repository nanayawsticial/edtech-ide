import * as Blockly from 'blockly';

const BLOCK_HELP_ITEM_ID = 'sticial_block_help';

/** The block's own explanation (its tooltip), or a general hint when it has none. */
export function describeBlock(block: Blockly.BlockSvg) {
  const tooltip = Blockly.Tooltip.getTooltipOfObject(block).trim();
  const shown = block.toString().trim();
  const explanation = tooltip || 'Try it in your program and select it with the code showing: the highlighted lines are what it does.';
  return shown ? `${shown}\n\n${explanation}` : explanation;
}

/**
 * Adds "What does this block do?" to the right-click menu of every block, on the canvas and in
 * the drawer. The answer opens in the editor's own dialog (Blockly.dialog.alert).
 */
export function registerBlockHelpMenu() {
  const registry = Blockly.ContextMenuRegistry.registry;
  if (registry.getItem(BLOCK_HELP_ITEM_ID)) return;
  registry.register({
    id: BLOCK_HELP_ITEM_ID,
    scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK,
    displayText: 'What does this block do?',
    weight: -10,
    preconditionFn: (scope) => (scope.block ? 'enabled' : 'hidden'),
    callback: (scope) => {
      if (scope.block) Blockly.dialog.alert(describeBlock(scope.block));
    },
  });
}

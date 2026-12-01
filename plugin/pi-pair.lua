-- The repository root is a normal Neovim plugin; the companion itself lives
-- beside the other editor integrations, and does not start Pi until :Pair.
if vim.g.loaded_pi_pair then return end
vim.g.loaded_pi_pair = true
local file = debug.getinfo(1, 'S').source:sub(2)
local root = vim.fn.fnamemodify(file, ':h:h')
vim.opt.runtimepath:append(root .. '/editors/neovim')
vim.api.nvim_create_user_command('Pair', function(options)
  require('pi_pair').start(options.args ~= '' and vim.fn.fnamemodify(options.args, ':p') or nil)
end, { nargs = '?', complete = 'dir', desc = 'Start Pi Pair in this project' })

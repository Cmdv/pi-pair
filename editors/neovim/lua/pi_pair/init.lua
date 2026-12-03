local uv = vim.uv or vim.loop
local api = vim.api
local view = require('pi_pair.view')
local M = {}
local launches = {}
local here = debug.getinfo(1, 'S').source:sub(2)
local helper = vim.fn.fnamemodify(here, ':h:h:h') .. '/bridge.mjs'

local function notify(message, level)
  vim.notify('Pi Pair: ' .. message, level or vim.log.levels.ERROR)
end
local function stop(launch, kill_terminal)
  if launch.stopped then return end
  launch.stopped = true
  if launch.owner then view.reset(launch.owner); launch.owner = nil end
  if launch.helper and launch.helper > 0 then pcall(vim.fn.jobstop, launch.helper) end
  if kill_terminal and launch.job and launch.job > 0 then pcall(vim.fn.jobstop, launch.job) end
  launches[launch] = nil
end
local function launch_terminal(launch, message)
  if launch.stopped then return end
  if not api.nvim_win_is_valid(launch.source_window) then error('The source window was closed before Pi started') end
  local buffer = api.nvim_create_buf(false, true)
  local ok, err = pcall(function()
    local window = api.nvim_open_win(buffer, true, { split = 'right', win = launch.source_window })
    launch.terminal_window, launch.terminal_buffer = window, buffer
    vim.wo[window].number = false; vim.wo[window].relativenumber = false; vim.wo[window].signcolumn = 'no'
    local command = { launch.command, '--pair' }
    for _, arg in ipairs(launch.args) do table.insert(command, arg) end
    launch.job = vim.fn.jobstart(command, {
      term = true, cwd = launch.root,
      env = { PI_PAIR_BRIDGE_ENDPOINT = message.endpoint, PI_PAIR_BRIDGE_TOKEN = message.token, PI_PAIR_EDITOR = '' },
      on_exit = function() stop(launch, false) end,
    })
    if launch.job <= 0 then error('Could not start Pi') end
    api.nvim_create_autocmd('BufWipeout', { buffer = buffer, once = true, callback = function() stop(launch, true) end })
    api.nvim_create_autocmd('WinClosed', { pattern = tostring(window), once = true, callback = function() stop(launch, true) end })
    vim.cmd('startinsert')
  end)
  if not ok then
    if api.nvim_buf_is_valid(buffer) then pcall(api.nvim_buf_delete, buffer, { force = true }) end
    error(err)
  end
end
local function receive(launch, message)
  if launch.stopped or type(message) ~= 'table' then return end
  if message.type == 'ready' then
    if launch.ready then error('Duplicate bridge setup') end
    launch.ready = true
    launch_terminal(launch, message)
  elseif message.type == 'connect' then
    if launch.owner then view.reset(launch.owner) end
    launch.owner = { id = message.owner, source_window = launch.source_window, terminal_window = launch.terminal_window }
  elseif message.type == 'disconnect' then
    if launch.owner and launch.owner.id == message.owner then view.reset(launch.owner); launch.owner = nil end
  elseif message.type == 'call' then
    local result
    if not launch.owner or launch.owner.id ~= message.owner then result = { ok = false, error = 'Editor connection is no longer active' }
    else
      local ok, value = pcall(view.call, launch.owner, message.root, message.method, message.args)
      result = ok and value or { ok = false, error = tostring(value) }
      if ok and message.method == 'show' then launch.owner.show_request = message.id
      elseif ok and message.method == 'clear' then launch.owner.show_request = nil
      elseif ok and message.method == 'diff' then launch.owner.diff_request = message.id
      elseif ok and message.method == 'diff_close' and not launch.owner.diff then launch.owner.diff_request = nil end
    end
    vim.fn.chansend(launch.helper, vim.json.encode({ type = 'result', id = message.id, result = result }) .. '\n')
  elseif message.type == 'cancel' then
    local owner = launch.owner
    if owner and owner.id == message.owner then
      if message.method == 'show' and owner.show_request == message.id then view.cancel(owner, 'show'); owner.show_request = nil
      elseif message.method == 'diff' and owner.diff_request == message.id then view.cancel(owner, 'diff'); owner.diff_request = nil end
    end
  else error('Invalid bridge message') end
end
local function on_output(launch, data)
  if launch.stopped or not data or #data == 0 then return end
  launch.pending = launch.pending .. data[1]
  for i = 2, #data do
    local line = launch.pending
    launch.pending = data[i]
    if #line > 2 * 1024 * 1024 then error('Bridge message too large') end
    if line ~= '' then receive(launch, vim.json.decode(line)) end
  end
  if #launch.pending > 2 * 1024 * 1024 then error('Bridge message too large') end
end

function M.start(directory)
  if vim.fn.has('win32') == 1 then notify('The Neovim companion currently supports macOS and Linux only.'); return end
  if vim.fn.has('nvim-0.10') == 0 then notify('Neovim 0.10 or newer is required.'); return end
  local root = uv.fs_realpath(directory or vim.fn.getcwd())
  if not root or not uv.fs_stat(root) or uv.fs_stat(root).type ~= 'directory' then notify('Open a local project directory first.'); return end
  local command, node, args = vim.g.pi_pair_command or 'pi', vim.g.pi_pair_node or 'node', vim.g.pi_pair_args or {}
  if type(command) ~= 'string' or type(node) ~= 'string' or type(args) ~= 'table' or not vim.islist(args) then notify('Invalid Pi command, Node command or argument list.'); return end
  for _, arg in ipairs(args) do if type(arg) ~= 'string' then notify('Pi arguments must be strings.'); return end end
  if vim.fn.executable(command) ~= 1 then notify('Cannot find Pi; set vim.g.pi_pair_command to its executable.'); return end
  if vim.fn.executable(node) ~= 1 then notify('Cannot find Node.js 22.19 or newer; set vim.g.pi_pair_node.'); return end
  if vim.fn.filereadable(helper) ~= 1 then notify('The bridge helper is missing; reinstall the complete plugin.'); return end
  local launch = { root = root, command = command, args = args, source_window = api.nvim_get_current_win(), pending = '' }
  launches[launch] = true
  launch.helper = vim.fn.jobstart({ node, helper, root }, {
    cwd = root,
    on_stdout = function(_, data)
      local ok, err = pcall(on_output, launch, data)
      if not ok then notify('Bridge failed: ' .. tostring(err)); stop(launch, false) end
    end,
    on_stderr = function(_, data)
      if data and table.concat(data, '') ~= '' then launch.error = (launch.error or '') .. table.concat(data, '\n') end
    end,
    on_exit = function(_, code)
      if not launch.stopped then
        notify('Bridge stopped' .. (code ~= 0 and (': ' .. (launch.error or ('exit ' .. code))) or '') .. '. Start a new :Pair session to reconnect.')
        stop(launch, false)
      end
    end,
  })
  if launch.helper <= 0 then notify('Could not start the bridge helper.'); stop(launch, false) end
end

return M

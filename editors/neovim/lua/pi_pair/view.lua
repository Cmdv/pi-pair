local paths = require('pi_pair.paths')
local api = vim.api
local M = {}
local serial = 0

local function keys(value, required, optional)
  if type(value) ~= 'table' or vim.islist(value) then return false end
  local allowed = {}
  for _, key in ipairs(required) do allowed[key] = true; if value[key] == nil then return false end end
  for _, key in ipairs(optional or {}) do allowed[key] = true end
  for key in pairs(value) do if not allowed[key] then return false end end
  return true
end
local function id(value) return type(value) == 'number' and value >= 1 and value <= 9007199254740991 and value == math.floor(value) end
local function source(root, range)
  if not keys(range, { 'path', 'start_line', 'end_line' }) or not id(range.start_line) or not id(range.end_line) or range.end_line < range.start_line then error('Invalid source range') end
  local path = paths.target(root, range.path, false)
  local stat = paths.stat(path)
  if not stat or stat.type ~= 'file' then error('The source file is unavailable') end
  local buffer = vim.fn.bufadd(path)
  vim.fn.bufload(buffer)
  if not api.nvim_buf_is_loaded(buffer) or range.end_line > api.nvim_buf_line_count(buffer) then error('The source range is outside the current buffer') end
  return buffer
end
local function clear_namespace(ns)
  if not ns then return end
  for _, buffer in ipairs(api.nvim_list_bufs()) do
    if api.nvim_buf_is_valid(buffer) and api.nvim_buf_is_loaded(buffer) then pcall(api.nvim_buf_clear_namespace, buffer, ns, 0, -1) end
  end
end
local function clear(owner)
  clear_namespace(owner.namespace)
  owner.namespace = nil
end
local function close_diff(owner)
  local diff = owner.diff
  owner.diff = nil
  if not diff then return end
  if api.nvim_buf_is_valid(diff.buffer) then pcall(api.nvim_buf_delete, diff.buffer, { force = true }) end
end
function M.reset(owner) clear(owner); close_diff(owner) end
function M.cancel(owner, method)
  if method == 'show' then clear(owner)
  elseif method == 'diff' then close_diff(owner) end
end

local function display(owner, buffer, focus)
  local window = owner.source_window
  if not window or not api.nvim_win_is_valid(window) then window = nil end
  if window then
    local old = api.nvim_win_get_buf(window)
    if old ~= buffer and vim.bo[old].modified and not vim.o.hidden and vim.bo[old].bufhidden ~= 'hide' then window = nil end
    if vim.bo[old].buftype == 'terminal' then window = nil end
  end
  if not window then
    if not owner.terminal_window or not api.nvim_win_is_valid(owner.terminal_window) then error('Pair terminal window is unavailable') end
    window = api.nvim_open_win(buffer, false, { split = 'left', win = owner.terminal_window })
    owner.source_window = window
  else
    api.nvim_win_set_buf(window, buffer)
  end
  if focus then api.nvim_set_current_win(window) end
  return window
end

local function show(owner, root, args)
  if not keys(args, { 'ranges' }) or type(args.ranges) ~= 'table' or not vim.islist(args.ranges) or #args.ranges == 0 then error('Invalid ranges') end
  local prepared = {}
  for _, range in ipairs(args.ranges) do
    local buffer = source(root, range)
    table.insert(prepared, { buffer = buffer, start = range.start_line, finish = range.end_line, tick = api.nvim_buf_get_changedtick(buffer) })
  end
  serial = serial + 1
  local ns = api.nvim_create_namespace('pi-pair-' .. serial)
  local ok, err = pcall(function()
    for _, range in ipairs(prepared) do
      if api.nvim_buf_get_changedtick(range.buffer) ~= range.tick then error('Source changed while showing the range') end
      api.nvim_buf_set_extmark(range.buffer, ns, range.start - 1, 0, { end_row = range.finish, hl_group = 'Visual', hl_eol = true, strict = false })
    end
    local first = prepared[1]
    local window = display(owner, first.buffer, false)
    api.nvim_win_set_cursor(window, { first.start, 0 })
  end)
  if not ok then clear_namespace(ns); error(err) end
  clear(owner)
  owner.namespace = ns
  local attached = {}
  for _, range in ipairs(prepared) do
    if not attached[range.buffer] then
      attached[range.buffer] = true
      local function invalidate()
        -- Changed or unloaded source is no longer verified.
        vim.schedule(function() if owner.namespace == ns then clear(owner) end end)
      end
      api.nvim_buf_attach(range.buffer, false, { on_lines = function()
        invalidate()
        return true
      end, on_detach = invalidate })
    end
  end
  return { ok = true }
end

local function snapshot(owner, root, args)
  -- The shared Node checkDiff has validated the complete request and limits.
  -- Resolve relative paths as well, including missing leaves and symlinks.
  for _, file in ipairs(args.files) do paths.target(root, file.path, args.phase == 'proposal') end
  local lines = { 'Pi Pair ' .. args.phase:upper() .. ' · decide in Pi',
    'Request ' .. args.request .. (args.task ~= vim.NIL and (' · ' .. args.task) or '') .. (args.partial and ' · PARTIAL' or ''), '' }
  for _, file in ipairs(args.files) do
    table.insert(lines, '=== ' .. file.path .. (file.changedSince and ' · saved file changed since' or '') .. ' ===')
    if file.why then table.insert(lines, 'Reason: ' .. file.why) end
    if file.requests and #file.requests > 0 then table.insert(lines, 'Requests: ' .. table.concat(file.requests, ', ')) end
    if file.unavailable then table.insert(lines, 'Unavailable: ' .. file.unavailable)
    else
      table.insert(lines, file.before == vim.NIL and '--- /dev/null (new file)' or '--- before')
      table.insert(lines, '+++ after')
      local patch = vim.diff(file.before == vim.NIL and '' or file.before, file.after, { result_type = 'unified', ctxlen = 3 })
      for _, line in ipairs(vim.split(patch, '\n', { plain = true })) do table.insert(lines, line) end
    end
    table.insert(lines, '')
  end
  local buffer = api.nvim_create_buf(false, true)
  local ok, err = pcall(function()
    vim.bo[buffer].buftype = 'nofile'; vim.bo[buffer].bufhidden = 'wipe'; vim.bo[buffer].swapfile = false
    api.nvim_buf_set_lines(buffer, 0, -1, false, lines)
    vim.bo[buffer].filetype = 'diff'; vim.bo[buffer].modifiable = false; vim.bo[buffer].readonly = true
    if not owner.terminal_window or not api.nvim_win_is_valid(owner.terminal_window) then error('Pair terminal window is unavailable') end
    local window = api.nvim_open_win(buffer, args.focus == true, { split = 'left', win = owner.terminal_window })
    owner.pending_diff_window = window
  end)
  if not ok then if api.nvim_buf_is_valid(buffer) then pcall(api.nvim_buf_delete, buffer, { force = true }) end; error(err) end
  close_diff(owner)
  owner.diff = { id = args.id, buffer = buffer, window = owner.pending_diff_window }
  owner.pending_diff_window = nil
  return { ok = true }
end

function M.call(owner, root, method, args)
  if method == 'buffer_state' then
    if not keys(args, { 'paths' }) then error('Invalid buffer state request') end
    return paths.buffers(root, args.paths)
  elseif method == 'open' then
    if not keys(args, { 'path' }) then error('Invalid open request') end
    local target = paths.target(root, args.path, false)
    local stat = paths.stat(target)
    if not stat or stat.type ~= 'file' then error('The source file is unavailable') end
    local buffer = vim.fn.bufadd(target); vim.fn.bufload(buffer)
    display(owner, buffer, false)
    return { ok = true }
  elseif method == 'open_location' then
    local buffer = source(root, args)
    local window = display(owner, buffer, true)
    api.nvim_win_set_cursor(window, { args.start_line, 0 })
    vim.cmd('normal! V')
    api.nvim_win_set_cursor(window, { args.end_line, 0 })
    return { ok = true }
  elseif method == 'show' then return show(owner, root, args)
  elseif method == 'clear' then
    if not keys(args, { 'all' }) or args.all ~= true then error('Invalid clear request') end
    clear(owner); return { ok = true }
  elseif method == 'diff' then return snapshot(owner, root, args)
  elseif method == 'diff_close' then
    if owner.diff and owner.diff.id == args.id then close_diff(owner) end
    return { ok = true }
  end
  error('Unsupported editor method')
end
return M

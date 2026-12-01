local uv = vim.uv or vim.loop
local M = {}

local function relative(path)
  if type(path) ~= 'string' or path == '' or #path > 4096 or path:find('[%z\1-\31\\:]') or path:sub(1, 1) == '/' or path:sub(-1) == '/' or path:find('//', 1, true) then return false end
  for part in path:gmatch('[^/]+') do if part == '.' or part == '..' then return false end end
  return true
end
M.relative = relative

local function within(root, path)
  return path == root or path:sub(1, #root + (root == '/' and 0 or 1)) == (root == '/' and '/' or root .. '/')
end
M.within = within

-- Resolve existing ancestors even when the leaf does not exist. A dangling
-- symlink or an inaccessible ancestor is uncheckable, never a clean result.
function M.resolve(path)
  local absolute = vim.fn.fnamemodify(path, ':p'):gsub('/+$', '')
  if absolute == '' then absolute = '/' end
  local suffix, current = {}, absolute
  while true do
    local real, _, code = uv.fs_realpath(current)
    if real then
      for i = #suffix, 1, -1 do real = (real == '/' and '/' or real .. '/') .. suffix[i] end
      return real
    end
    local stat, _, stat_code = uv.fs_lstat(current)
    if stat or (code ~= 'ENOENT' and code ~= 'ENOTDIR') or (stat_code ~= 'ENOENT' and stat_code ~= 'ENOTDIR') then
      error('Cannot resolve editor path: ' .. path)
    end
    if current == '/' then error('Cannot resolve editor path: ' .. path) end
    local parent, name = current:match('^(.*)/([^/]+)$')
    if not parent or not name then error('Invalid editor path') end
    table.insert(suffix, name)
    current = parent == '' and '/' or parent
  end
end

function M.target(root, path, external)
  if type(path) ~= 'string' or path == '' or #path > 4096 or path:find('[%z\1-\31]') then error('Invalid editor path') end
  local absolute = path:sub(1, 1) == '/'
  if absolute and not external then error('Expected a project-relative path') end
  if not absolute and not relative(path) then error('Invalid project-relative path') end
  local target = M.resolve(absolute and path or (root .. '/' .. path))
  if not absolute and not within(root, target) then error('Source path leaves the project') end
  return target
end

function M.stat(path)
  local value, _, code = uv.fs_stat(path)
  if not value and code ~= 'ENOENT' and code ~= 'ENOTDIR' then error('Cannot inspect editor path: ' .. path) end
  return value
end

function M.buffers(root, paths)
  local result, seen = {}, {}
  if type(paths) ~= 'table' or not vim.islist(paths) or #paths == 0 then error('Invalid buffer paths') end
  for _, path in ipairs(paths) do
    if seen[path] then error('Duplicate buffer path') end
    seen[path] = true
    local target = M.target(root, path, true)
    local target_stat = M.stat(target)
    local open, modified = false, false
    for _, buffer in ipairs(vim.api.nvim_list_bufs()) do
      local name = vim.api.nvim_buf_get_name(buffer)
      -- Non-file buffers have URI-like or non-absolute names. A named scratch
      -- buffer at an absolute file path is included conservatively.
      if name:sub(1, 1) == '/' then
        local resolved = M.resolve(name)
        local stat = M.stat(resolved)
        if resolved == target or (stat and target_stat and stat.dev == target_stat.dev and stat.ino == target_stat.ino) then
          open = true
          modified = modified or vim.bo[buffer].modified
        end
      end
    end
    table.insert(result, { path = path, open = open, modified = modified })
  end
  return { ok = true, buffers = result }
end
return M

local now = tonumber(ARGV[1])
local request_id = ARGV[2]
local dimension_count = #KEYS

for i = 1, dimension_count do
    local arg_index = 2 + ((i - 1) * 2)
    local window = tonumber(ARGV[arg_index + 1])
    local limit = tonumber(ARGV[arg_index + 2])
    local key = KEYS[i]

    redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
    if redis.call('ZCARD', key) >= limit then
        local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
        local retry_after = math.max(1, tonumber(oldest[2]) + window - now)
        return {0, retry_after}
    end
end

for i = 1, dimension_count do
    local arg_index = 2 + ((i - 1) * 2)
    local window = tonumber(ARGV[arg_index + 1])
    local key = KEYS[i]

    redis.call('ZADD', key, now, request_id)
    redis.call('EXPIRE', key, window)
end

return {1, 0}

import React, { useState, useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from 'react-query'
import { useNavigate } from 'react-router-dom'
import { AppLayout } from '../components/layout/AppLayout'
import { Button, Card, Flex, Text, Heading, Badge, Grid, Box, Callout } from '@radix-ui/themes'
import * as Icons from '@radix-ui/react-icons'
import { API_BASE_URL } from '../config'
import { useAuth } from '../contexts/AuthContext'
import { useRefresh } from '../contexts/RefreshContext'
import { telemetryService, ingestTokenService } from '../backendService'
import { subHours, subDays } from 'date-fns'
import { TimeRangePicker, TimeRange } from '../components/charts/TimeRangePicker'
import { TraceTimeSeriesChart } from '../components/charts/TraceTimeSeriesChart'
import { TracePieChart } from '../components/charts/TracePieChart'
import { TraceLatencyHistogram } from '../components/charts/TraceLatencyHistogram'
import { WelcomeBanner } from '../components/WelcomeBanner'
import {
  processTracesForTimeSeriesByOperation,
  processTracesForTimeSeriesBySession,
  processTracesForPieByOperation,
  processTracesForPieBySession,
  addColorsToData
} from '../utils/chartDataProcessing'

interface DashboardStats {
  totalTraces: number
  activeServices: number
  errorRate: number
  avgResponseTime: number
}

export const DashboardPage: React.FC = () => {
  const { token } = useAuth()
  const { refreshTrigger } = useRefresh()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [showWelcomeBanner, setShowWelcomeBanner] = useState(false)

  // State for time range
  const [timeRange, setTimeRange] = useState<TimeRange>({
    start: subHours(new Date(), 1),
    end: new Date(),
    label: 'Last 1 hour'
  })

  // Helper function to get current time range with updated end time for preset ranges
  const getCurrentTimeRange = (): TimeRange => {
    // For preset ranges, always update the end time to "now" to ensure real-time updates
    if (timeRange.label !== 'Custom') {
      const now = new Date()
      switch (timeRange.label) {
        case 'Last 1 hour':
          return { ...timeRange, start: subHours(now, 1), end: now }
        case 'Last 24 hours':
          return { ...timeRange, start: subHours(now, 24), end: now }
        case 'Last 7 days':
          return { ...timeRange, start: subDays(now, 7), end: now }
        case 'Last 30 days':
          return { ...timeRange, start: subDays(now, 30), end: now }
        default:
          return timeRange
      }
    }
    return timeRange
  }

  // Check if user should see welcome banner (new user with fresh token)
  useEffect(() => {
    const checkForWelcomeBanner = async () => {
      if (token) {
        try {
          const tokens = await ingestTokenService.fetchAll(token)
          if (tokens.length === 1) {
            // If user has exactly one token, they might be new
            const tokenAge = new Date().getTime() - new Date(tokens[0].created_at).getTime()
            const oneHourInMs = 60 * 60 * 1000

            // Show banner if token was created within the last hour and banner hasn't been dismissed
            if (tokenAge < oneHourInMs && !localStorage.getItem('welcomeBannerDismissed')) {
              setShowWelcomeBanner(true)
            }
          }
        } catch (error) {
          console.error('Failed to check for welcome banner:', error)
        }
      }
    }
    checkForWelcomeBanner()
  }, [token])

  const handleDismissWelcomeBanner = () => {
    setShowWelcomeBanner(false)
    localStorage.setItem('welcomeBannerDismissed', 'true')
  }

  // Fetch resources
  const { data: resources = [], isLoading: resourcesLoading } = useQuery(
    ['resources', refreshTrigger],
    async () => {
      const response = await fetch(`${API_BASE_URL}/telemetry/fetch_resources`, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      })
      if (!response.ok) throw new Error('Failed to fetch resources')
      return response.json()
    },
    {
      enabled: !!token,
      keepPreviousData: true,
      refetchOnWindowFocus: false,
      staleTime: 4000 // Consider data fresh for 4 seconds (just under the 5s refresh interval)
    }
  )

  // Fetch traces for the selected time range for charts
  const { data: tracesResponse } = useQuery(
    ['dashboard-traces', timeRange.label, refreshTrigger],
    async () => {
      const currentRange = getCurrentTimeRange()
      return telemetryService.fetchTraces(token!, {
        start_time: currentRange.start.toISOString(),
        end_time: currentRange.end.toISOString(),
        limit: 1000,
      })
    },
    {
      enabled: !!token,
      keepPreviousData: true,
      refetchOnWindowFocus: false,
      staleTime: 4000 // Consider data fresh for 4 seconds (just under the 5s refresh interval)
    }
  )
  const traces = tracesResponse?.traces || []

  // Fetch spans for the selected time range for latency histogram
  const { data: spansResponse } = useQuery(
    ['dashboard-spans', timeRange.label, refreshTrigger],
    async () => {
      const currentRange = getCurrentTimeRange()
      return telemetryService.fetchSpans(token!, {
        start_time: currentRange.start.toISOString(),
        end_time: currentRange.end.toISOString(),
        limit: 1000,
      })
    },
    {
      enabled: !!token,
      keepPreviousData: true,
      refetchOnWindowFocus: false,
      staleTime: 4000 // Consider data fresh for 4 seconds (just under the 5s refresh interval)
    }
  )
  const spans = spansResponse?.spans || []

  // Fetch traces for the selected time range to calculate stats
  const { data: statsTracesResponse } = useQuery(
    ['dashboard-stats-traces', timeRange.label, refreshTrigger],
    async () => {
      const currentRange = getCurrentTimeRange()
      return telemetryService.fetchTraces(token!, {
        start_time: currentRange.start.toISOString(),
        end_time: currentRange.end.toISOString(),
        limit: 1000,
      })
    },
    {
      enabled: !!token,
      keepPreviousData: true,
      refetchOnWindowFocus: false,
      staleTime: 4000 // Consider data fresh for 4 seconds (just under the 5s refresh interval)
    }
  )
  const statsTraces = statsTracesResponse?.traces || []


  // Calculate real stats from selected time range data
  const stats: DashboardStats = {
    totalTraces: statsTraces.length,
    activeServices: resources.length,
    errorRate: statsTraces.length > 0
      ? (statsTraces.filter((trace: any) => trace.status === 'error').length / statsTraces.length) * 100
      : 0,
    avgResponseTime: statsTraces.length > 0
      ? statsTraces.reduce((sum: number, trace: any) => sum + (trace.duration_ms || 0), 0) / statsTraces.length
      : 0,
  }

  // Process chart data with memoization to prevent unnecessary recalculations
  const operationTimeSeriesData = useMemo(() => {
    const currentRange = getCurrentTimeRange()
    return processTracesForTimeSeriesByOperation(traces, currentRange)
  }, [traces, timeRange.label, refreshTrigger])

  const sessionTimeSeriesData = useMemo(() => {
    const currentRange = getCurrentTimeRange()
    return processTracesForTimeSeriesBySession(traces, currentRange)
  }, [traces, timeRange.label, refreshTrigger])

  const operationPieData = useMemo(() =>
    addColorsToData(processTracesForPieByOperation(traces)),
    [traces]
  )

  const sessionPieData = useMemo(() =>
    addColorsToData(processTracesForPieBySession(traces)),
    [traces]
  )

  const statCards = useMemo(() => [
    {
      title: 'Tool Calls',
      value: stats.totalTraces.toLocaleString(),
      icon: Icons.ActivityLogIcon,
    },
    {
      title: 'Active MCP Servers',
      value: stats.activeServices.toString(),
      icon: Icons.ComponentInstanceIcon,
    },
    {
      title: 'Error Rate',
      value: `${stats.errorRate.toFixed(2)}%`,
      icon: Icons.ExclamationTriangleIcon,
    },
    {
      title: 'Avg. Response Time',
      value: `${stats.avgResponseTime.toFixed(2)} ms`,
      icon: Icons.ClockIcon,
    },
  ], [stats.totalTraces, stats.activeServices, stats.errorRate, stats.avgResponseTime])

  return (
    <AppLayout>
      <Flex direction="column" gap="6">
        {/* Welcome Banner for new users */}
        {showWelcomeBanner && (
          <WelcomeBanner onDismiss={handleDismissWelcomeBanner} />
        )}

        {/* Page header */}
        <Flex justify="between" align="center">
          <Box>
            <Heading size="6">Dashboard</Heading>
            <Text color="gray">
              Overview of your telemetry data and system health
            </Text>
          </Box>
          <Flex gap="3" align="center">
            <TimeRangePicker
              currentRange={timeRange}
              onTimeRangeChange={setTimeRange}
              preferenceKey="dashboard_time_range"
            />
          </Flex>
        </Flex>

        {/* Quick stats cards */}
        <Grid columns={{ initial: '1', sm: '2', lg: '4' }} gap="4">
          {statCards.map((stat) => {
            const Icon = stat.icon
            return (
              <Card key={stat.title} style={{ padding: '20px' }}>
                <Flex align="center" gap="4">
                  <Flex
                    align="center"
                    justify="center"
                    style={{
                      width: '40px',
                      height: '40px',
                      backgroundColor: 'var(--blue-3)',
                      borderRadius: 'var(--radius-2)',
                      color: 'var(--blue-9)'
                    }}
                  >
                    <Icon width="24" height="24" />
                  </Flex>
                  <Box style={{ flex: 1 }}>
                    <Text size="2" color="gray" weight="medium" style={{ marginBottom: '4px', display: 'block' }}>{stat.title}</Text>
                    <Text size="6" weight="bold" style={{ marginBottom: '8px', display: 'block' }}>{stat.value}</Text>
                  </Box>
                </Flex>
              </Card>
            )
          })}
        </Grid>

        {/* Charts Section */}
        <Flex direction="column" gap="4">
          <Box>
            <Heading size="4">Analytics</Heading>
            <Text size="2" color="gray">Telemetry data visualization for {timeRange.label.toLowerCase()}</Text>
          </Box>

          {/* Top row - Line charts */}
          <Grid columns={{ initial: '1', lg: '2' }} gap="4">
            <TraceTimeSeriesChart
              key="operation-timeseries"
              title="Tool Calls by Operation"
              data={operationTimeSeriesData}
              height={300}
            />
            <TraceTimeSeriesChart
              key="session-timeseries"
              title="Tool Calls by Session ID"
              data={sessionTimeSeriesData}
              height={300}
            />
          </Grid>

          {/* Bottom row - Pie charts */}
          <Grid columns={{ initial: '1', lg: '2' }} gap="4">
            <TracePieChart
              key="operation-pie"
              title="Tool Calls by Operation"
              data={operationPieData}
              height={300}
              groupBy="tool"
              traces={traces}
            />
            <TracePieChart
              key="session-pie"
              title="Tool Calls by Session ID"
              data={sessionPieData}
              height={300}
              groupBy="session"
              traces={traces}
            />
          </Grid>

          {/* Latency Histogram */}
          <TraceLatencyHistogram
            key="latency-histogram"
            title="Tool Call Latency Distribution"
            data={spans as any}
            height={300}
          />
        </Flex>

        {/* Service overview */}
        <Card style={{ padding: '24px' }}>
          <Flex direction="column" gap="6">
            <Box style={{ borderBottom: '1px solid var(--gray-6)', paddingBottom: '20px' }}>
              <Heading size="4" style={{ marginBottom: '8px' }}>MCP Servers</Heading>
              <Text size="2" color="gray">Active MCP servers and their status</Text>
            </Box>
            <Box>
              {resourcesLoading ? (
                <Flex direction="column" gap="3">
                  {[...Array(3)].map((_, i) => (
                    <Box key={i} className="loading-skeleton" style={{ height: '64px', borderRadius: 'var(--radius-2)' }} />
                  ))}
                </Flex>
              ) : resources.length > 0 ? (
                <Flex direction="column" gap="5">
                  {resources.slice(0, 5).map((resource: any) => (
                    <Flex
                      key={resource.uuid}
                      justify="between"
                      align="center"
                      style={{
                        padding: '12px 16px',
                        borderRadius: 'var(--radius-2)',
                        cursor: 'pointer',
                        transition: 'background-color 0.2s',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = 'var(--gray-3)'
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'transparent'
                      }}
                      onClick={() => navigate(`/server-analytics?resourceId=${resource.uuid}`)}
                    >
                      <Flex align="center" gap="4">
                        <Badge color="green" variant="soft" style={{ width: '8px', height: '8px', padding: 0 }} />
                        <Box>
                          <Text size="2" weight="medium" style={{ marginBottom: '2px', display: 'block' }}>
                            {resource.service_name}
                          </Text>
                          <Text size="1" color="gray">
                            {resource.service_version || 'No version'}
                          </Text>
                        </Box>
                      </Flex>
                      <Flex align="center" gap="3">
                        <Text size="1" color="gray">
                          Last seen: {new Date(resource.last_seen).toLocaleTimeString()}
                        </Text>
                        <Icons.ChevronRightIcon width="16" height="16" color="var(--gray-9)" />
                      </Flex>
                    </Flex>
                  ))}
                </Flex>
              ) : (
                <Flex direction="column" align="center" justify="center" style={{ padding: '32px 0', textAlign: 'center' }}>
                  <Icons.ComponentInstanceIcon width="48" height="48" color="var(--gray-8)" />
                  <Text size="2" color="gray" style={{ marginTop: '8px' }}>No services found</Text>
                  <Text size="1" color="gray">
                    MCP servers will appear here once telemetry data is ingested
                  </Text>
                </Flex>
              )}
            </Box>
          </Flex>
        </Card>

      </Flex>
    </AppLayout>
  )
}
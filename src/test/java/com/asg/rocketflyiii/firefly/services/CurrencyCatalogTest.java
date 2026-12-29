package com.asg.rocketflyiii.firefly.services;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.asg.rocketflyiii.firefly.api.FireflyClient;
import com.asg.rocketflyiii.firefly.dto.*;
import java.time.Clock;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class CurrencyCatalogTest {
    private FireflyPage page(int index, String code, int digits) {
        var item = new ObjectMapper().readTree("""
                {"attributes":{"code":"%s","symbol":"T","decimal_places":%d}}
                """.formatted(code, digits));
        return new FireflyPage(List.of(item), new FireflyMeta(new FireflyPagination(2, 1, 1, index, 2)));
    }

    @Test
    void refreshIsAtomicAndRecoversAfterFailure() {
        var client = mock(FireflyClient.class);
        var clock = mock(Clock.class);
        when(clock.millis()).thenReturn(1000L);
        var catalog = new CurrencyCatalog(client, clock);
        when(client.getCurrenciesPage(1)).thenReturn(page(1, "JPY", 0));
        when(client.getCurrenciesPage(2)).thenReturn(page(2, "TEST", 12))
                .thenThrow(new IllegalStateException("offline")).thenReturn(page(2, "TEST", 3));
        assertEquals(0, catalog.definitions().get("JPY").decimals());
        assertEquals(12, catalog.definitions().get("TEST").decimals());
        verify(client).getCurrenciesPage(2);
        when(clock.millis()).thenReturn(301000L);
        assertTrue(catalog.definitions().isEmpty());
        assertTrue(catalog.definitions().isEmpty());
        verify(client, times(2)).getCurrenciesPage(1);
        when(clock.millis()).thenReturn(316000L);
        assertEquals(3, catalog.definitions().get("TEST").decimals());
    }
}

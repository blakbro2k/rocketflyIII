package com.asg.rocketflyiii.controllers;

import com.asg.rocketflyiii.controllers.AccountController.MappingAccount;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class MerchantSuggestionsTest {
    @Test
    void matchesOnlyUniqueCompatibleNamesOrVisibleHistory() {
        var accounts = List.of(new MappingAccount("1","Example, Inc.","expense"),
                new MappingAccount("2","Store Music","expense"), new MappingAccount("3","Store Books","expense"));
        var result = MerchantSuggestions.resolve(accounts, new MerchantSuggestions.Request(List.of(
                new MerchantSuggestions.Item(1,"PreApproved Payment Bill User Payment:ExamplePayPal Balance -2 USD",true),
                new MerchantSuggestions.Item(2,"Store",true),
                new MerchantSuggestions.Item(3,"Example",false),
                new MerchantSuggestions.Item(4,"Alias",true),
                new MerchantSuggestions.Item(5,"Mass Pay Payment: New Merchant\nID: A12345678",false)),
                List.of(new MerchantSuggestions.Prior("Alias","1"),new MerchantSuggestions.Prior("New Merchant","99")))).suggestions();
        assertTrue(result.get(0).automatic());
        assertEquals(2,result.get(1).ids().size());
        assertFalse(result.get(1).automatic());
        assertFalse(result.get(2).automatic());
        assertTrue(result.get(3).automatic());
        assertEquals("New Merchant",result.get(4).name());
        assertTrue(result.get(4).ids().isEmpty());
    }
}
